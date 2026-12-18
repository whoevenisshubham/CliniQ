import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { resolvePrincipal } from "@/lib/server/auth/context";
import {
  DEMO_COOKIE_NAME,
  demoCookieOptions,
  getVerifiedAuthSessionId,
  isDemoAccountEmail,
  provisionIsolatedDemoSession,
  retireIsolatedDemoSession,
} from "@/lib/server/demo/session";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "INVALID_CREDENTIALS", "Enter your email and password.");
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(key => !["email", "password"].includes(key)) ||
        typeof input.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email) || input.email.length > 254 ||
        typeof input.password !== "string" || input.password.length < 1 || input.password.length > 1024) {
      throw new HttpError(400, "INVALID_CREDENTIALS", "Enter your email and password.");
    }
    const client = await getSupabaseServerClient();
    const { data: signInData, error } = await client.auth.signInWithPassword({ email: input.email, password: input.password });
    if (error) throw new HttpError(401, "LOGIN_FAILED", "Sign-in failed. Check your credentials and try again.");

    let provisioned: { userId: string; cookieValue: string; authSessionId: string } | null = null;
    try {
      const user = await resolvePrincipal(client, { bootstrapDemoLogin: isDemoAccountEmail(input.email) });
      let demoSession: Awaited<ReturnType<typeof provisionIsolatedDemoSession>> = null;
      if (isDemoAccountEmail(user.email)) {
        const authSessionId = await getVerifiedAuthSessionId(
          client,
          user.authUserId,
          signInData?.session?.access_token
        );
        if (!authSessionId) {
          throw new HttpError(
            503,
            "DEMO_PROVISION_UNAVAILABLE",
            "Unable to verify authenticated demo session. Please try again."
          );
        }
        demoSession = await provisionIsolatedDemoSession({
          userId: user.id,
          authUserId: user.authUserId,
          role: user.role,
          authSessionId,
        });
        if (!demoSession) {
          throw new HttpError(
            503,
            "DEMO_PROVISION_UNAVAILABLE",
            "Unable to start an isolated demo sandbox. Please try again."
          );
        }
        provisioned = {
          userId: user.id,
          cookieValue: demoSession.cookieValue,
          authSessionId,
        };
        user.memberships = user.role === "patient" ? [] : [{ workspace_id: demoSession.workspaceId, role: user.role, status: "active" }];
      }
      const res = privateJson({
        data: {
          user,
          demoSession: demoSession
            ? {
                isolated: true,
                sessionId: demoSession.sessionId,
                workspaceId: demoSession.workspaceId,
                expiresAt: demoSession.expiresAt,
                idleExpiresAt: demoSession.idleExpiresAt,
              }
            : null,
        },
        meta: { requestId: crypto.randomUUID() },
      });
      if (demoSession) {
        (await cookies()).set(DEMO_COOKIE_NAME, demoSession.cookieValue, demoCookieOptions(demoSession.expiresAt));
      }
      return res;
    } catch (error) {
      if (provisioned) {
        const comp = await retireIsolatedDemoSession(provisioned);
        if (!comp.retired) {
          console.error(JSON.stringify({ event: "demo_provisioning_compensation_failed", reason: comp.reason ?? "UNKNOWN" }));
        }
      }
      await client.auth.signOut({ scope: "local" });
      try { (await cookies()).delete(DEMO_COOKIE_NAME); } catch {}
      throw error;
    }
  } catch (error) { return errorResponse(error); }
}
