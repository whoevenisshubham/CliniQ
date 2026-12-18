import "server-only";
import {cache} from "react";
import {cookies} from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { UserRole } from "@/lib/types";
import { getSupabaseAdminClient, getSupabaseServerClient } from "@/lib/supabase-server";
import {
  DEMO_COOKIE_NAME,
  getVerifiedAuthSessionId,
  isDemoAccountEmail,
  validateAndTouchDemoSession,
} from "@/lib/server/demo/session";
import { HttpError } from "../http";

export interface DemoSessionContext {
  sessionId: string;
  workspaceId: string;
  authSessionId: string;
  expiresAt: string;
  idleExpiresAt: string;
  demoPatientId?: string | null;
}

export interface Principal {
  id: string;
  authUserId: string;
  email: string;
  name: string;
  role: UserRole;
  avatar_url?: string;
  memberships?: { workspace_id: string; role: string; status: string }[];
  demoSession?: DemoSessionContext;
}

export interface ResolvePrincipalOptions {
  /** Narrow bootstrap flag used ONLY by POST /api/auth/login immediately after password auth, before demo_sessions provisioning. */
  bootstrapDemoLogin?: boolean;
}

const roles: readonly string[] = ["patient", "doctor", "receptionist", "admin", "nurse", "research"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Narrow bootstrap lookup used strictly inside POST /api/auth/login before a demo_sessions row exists
// (since private.current_app_user_id() fails closed for @cliniq.demo without an active demo_sessions row).
async function resolveDemoAccountForLogin(authUserId: string) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }
  const admin = getSupabaseAdminClient();
  const { data } = await admin
    .from("users")
    .select("id,auth_user_id,email,name,role,is_active,avatar_url,is_demo")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  if (!data || data.is_active !== true || !isDemoAccountEmail(data.email)) return null;
  return {
    ...data,
    workspace_memberships: [] as { workspace_id: string; role: string; status: string }[],
  };
}

// Verify Auth identity; resolve role and stable application ID from the active
// database account. Metadata and matching email addresses cannot grant access.
export async function resolvePrincipal(client: SupabaseClient, options?: ResolvePrincipalOptions): Promise<Principal> {
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) throw new HttpError(401, "AUTH_REQUIRED", "Sign in to continue.");
  const { data: queriedAccount, error } = await client.from("users")
    .select("id,auth_user_id,email,name,role,is_active,avatar_url,workspace_memberships(workspace_id,role,status)")
    .eq("auth_user_id", user.id).maybeSingle();
  if (error) throw new HttpError(503, "IDENTITY_SETUP_REQUIRED", "Account configuration needs attention.");
  let account = queriedAccount;
  if (!account && options?.bootstrapDemoLogin && isDemoAccountEmail(user.email)) {
    account = await resolveDemoAccountForLogin(user.id);
  }
  if (!account && isDemoAccountEmail(user.email)) {
    throw new HttpError(401, "DEMO_SESSION_EXPIRED", "Your demo session has expired or is invalid. Sign in again.");
  }
  if (!account || account.is_active !== true || account.auth_user_id !== user.id ||
      typeof account.id !== "string" || !uuid.test(account.id) || !roles.includes(account.role) ||
      typeof account.name !== "string" || typeof account.email !== "string") {
    throw new HttpError(403, "ACCOUNT_UNAVAILABLE", "This account is inactive or has not been linked. Contact the workspace owner.");
  }
  let memberships = Array.isArray((account as { workspace_memberships?: unknown }).workspace_memberships)
    ? ((account as unknown as { workspace_memberships: { workspace_id: string; role: string; status: string }[] }).workspace_memberships)
    : undefined;
  if (memberships === undefined) {
    const { data: fallbackMemberships, error: membershipError } = await client.from("workspace_memberships")
      .select("workspace_id,role,status").eq("user_id",account.id).eq("status","active");
    if(membershipError) throw new HttpError(503,"IDENTITY_SETUP_REQUIRED","Workspace configuration needs attention.");
    memberships = fallbackMemberships ?? [];
  }
  let active = memberships.filter(m=>m.role===account.role && m.status==="active");
  let demoSession: DemoSessionContext | undefined;
  if (isDemoAccountEmail(account.email) && !options?.bootstrapDemoLogin) {
    const authSessionId = await getVerifiedAuthSessionId(client, user.id);
    if (!authSessionId) {
      throw new HttpError(401, "DEMO_SESSION_EXPIRED", "Your authenticated demo session is missing or expired. Sign in again.");
    }
    let demoCookie: string | undefined;
    try {
      const jar = await cookies();
      demoCookie = jar.get(DEMO_COOKIE_NAME)?.value;
    } catch {
      // Outside Next.js request cookie store (e.g. direct unit tests)
    }
    if (!demoCookie) {
      throw new HttpError(401, "DEMO_SESSION_EXPIRED", "Your demo session is missing or expired. Sign in again.");
    }
    const checked = await validateAndTouchDemoSession({
      userId: account.id,
      cookieValue: demoCookie,
      authSessionId,
    });
    if (!checked.valid) {
      throw new HttpError(401, "DEMO_SESSION_EXPIRED", "Your demo session has expired or is invalid. Sign in again.");
    }
    demoSession = {
      sessionId: checked.sessionId,
      workspaceId: checked.workspaceId,
      authSessionId,
      expiresAt: checked.expiresAt,
      idleExpiresAt: checked.idleExpiresAt,
      demoPatientId: checked.patientId,
    };
    active = account.role === "patient" ? [] : [{ workspace_id: checked.workspaceId, role: account.role, status: "active" }];
  }
  if(account.role!=="patient" && !options?.bootstrapDemoLogin && !active.length) throw new HttpError(403,"MEMBERSHIP_REQUIRED","An active workspace assignment is required.");
  return { id: account.id, authUserId: user.id, email: account.email,
    name: account.name, role: account.role, avatar_url: account.avatar_url ?? undefined, memberships:active, demoSession };
}

// Request-scoped React cache deduplicates layout/page Auth reads; never shared across requests.
export const requirePrincipal = cache(async function requirePrincipal() {
  return resolvePrincipal(await getSupabaseServerClient());
});
