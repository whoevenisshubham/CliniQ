import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient } from "@/lib/supabase-server";
import { resolvePrincipal, type Principal } from "./context";
import { getRoleDashboardPath } from "@/lib/auth";
import { HttpError } from "../http";

async function ensureGooglePatientProfile(client: SupabaseClient, principal: Principal) {
  if (principal.role !== "patient" || !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return;
  }

  try {
    const admin = getSupabaseAdminClient();
    const { data: authData } = await client.auth.getUser();
    const authUser = authData?.user;
    const meta = (authUser?.user_metadata ?? {}) as Record<string, unknown>;
    const rawName =
      (typeof meta.full_name === "string" && meta.full_name.trim()) ||
      (typeof meta.name === "string" && meta.name.trim()) ||
      (principal.email ? principal.email.split("@")[0].replace(/[._-]+/g, " ") : "Patient");
    const displayName = rawName.slice(0, 120);

    if (principal.name === "Patient" && displayName && displayName !== "Patient") {
      await admin
        .from("users")
        .update({ name: displayName, updated_at: new Date().toISOString() })
        .eq("id", principal.id);
    }

    const { data: existingPatient } = await admin
      .from("patients")
      .select("id")
      .eq("user_id", principal.id)
      .maybeSingle();

    let patientId = existingPatient?.id as string | undefined;
    if (!patientId) {
      const { data: createdPatient } = await admin
        .from("patients")
        .insert({
          user_id: principal.id,
          name: displayName,
          preferred_language: "en",
          allergies: [],
          chronic_conditions: [],
        })
        .select("id")
        .maybeSingle();
      patientId = createdPatient?.id as string | undefined;
    }

    if (patientId) {
      const { data: existingRel } = await admin
        .from("care_relationships")
        .select("id")
        .eq("patient_id", patientId)
        .is("revoked_at", null)
        .limit(1);

      if (!existingRel?.length) {
        const { data: demoWs } = await admin
          .from("workspaces")
          .select("id")
          .eq("is_demo", true)
          .limit(1)
          .maybeSingle();

        if (demoWs?.id) {
          const { data: docs } = await admin
            .from("workspace_memberships")
            .select("user_id")
            .eq("workspace_id", demoWs.id)
            .eq("role", "doctor")
            .eq("status", "active");

          if (docs?.length) {
            await admin.from("care_relationships").insert(
              docs.map((d) => ({
                patient_id: patientId,
                workspace_id: demoWs.id,
                provider_id: d.user_id,
                scope: "clinical",
                granted_by: principal.id,
              }))
            );
          }
        }
      }
    }
  } catch (err) {
    console.warn("[auth/callback] Best-effort patient provisioning warning:", err instanceof Error ? err.message : err);
  }
}

const returns = new Set(["/patient","/patient/reports","/doctor","/receptionist","/admin"]);
export function completedSessionPath(home:string,next:string|null){return next&&returns.has(next)&&(next===home||next.startsWith(home+'/'))?next:home;}
export function validateCallback(request: Request) {
  const url = new URL(request.url);
  if (!process.env.APP_ORIGIN || url.origin!==process.env.APP_ORIGIN) throw new HttpError(403,"CALLBACK_ORIGIN_DENIED","Invalid callback origin.");
  const next=url.searchParams.get("next");
  if (url.searchParams.getAll("next").length>1 || (next!==null && !returns.has(next))) throw new HttpError(400,"INVALID_RETURN_PATH","Invalid return path.");
  const codes=url.searchParams.getAll("code");
  if(codes.length!==1 || !codes[0] || codes[0].length>2048 || url.searchParams.has("error")) throw new HttpError(400,"INVALID_CALLBACK","Sign-in could not be completed. Start again.");
  return { code:codes[0],next };
}

export async function completeCallback(client: SupabaseClient, code:string, next:string|null) {
  const {error}=await client.auth.exchangeCodeForSession(code);
  if(error) throw new HttpError(400,"INVALID_CALLBACK","Sign-in could not be completed. Start again.");
  try {
    const {error:bootstrapError}=await client.rpc("bootstrap_patient");
    if(bootstrapError) throw new HttpError(403,"ACCOUNT_UNAVAILABLE","Account linking requires attention. Contact the workspace owner.");
    const principal=await resolvePrincipal(client);
    await ensureGooglePatientProfile(client, principal);
    const home=getRoleDashboardPath(principal.role);
    return completedSessionPath(home,next);
  } catch(error) { await client.auth.signOut({scope:"local"}); throw error; }
}
