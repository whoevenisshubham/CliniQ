import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { errorResponse, HttpError, privateJson, requireSameOrigin } from "@/lib/server/http";
import { requireAuthContext } from "@/lib/server/scope";
import {
  DEMO_COOKIE_NAME,
  demoCookieOptions,
  extractAuthSessionId,
  isDemoAccountEmail,
  resetIsolatedDemoSession,
  validateAndTouchDemoSession,
} from "@/lib/server/demo/session";

export async function GET() {
  try {
    const { principal } = await requireAuthContext();
    if (!isDemoAccountEmail(principal.email)) {
      return privateJson({ isolated: false, demo: false });
    }
    const jar = await cookies();
    const raw = jar.get(DEMO_COOKIE_NAME)?.value;
    if (!raw) {
      throw new HttpError(401, "DEMO_SESSION_EXPIRED", "Your demo session is missing or expired. Sign in again.");
    }
    const checked = await validateAndTouchDemoSession({ userId: principal.id, cookieValue: raw });
    if (!checked.valid) {
      throw new HttpError(401, "DEMO_SESSION_EXPIRED", "Your demo session has expired. Sign in again to start a fresh sandbox.");
    }
    return privateJson({
      isolated: true,
      demo: true,
      sessionId: checked.sessionId,
      workspaceId: checked.workspaceId,
      expiresAt: checked.expiresAt,
      idleExpiresAt: checked.idleExpiresAt,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { principal } = await requireAuthContext();
    if (!isDemoAccountEmail(principal.email)) {
      throw new HttpError(403, "DEMO_ONLY_REQUIRED", "Isolated demo reset is restricted to synthetic demo accounts.");
    }
    const client = await getSupabaseServerClient();
    const { data: sessionData } = await client.auth.getSession();
    const authSessionId = extractAuthSessionId(sessionData?.session?.access_token);

    const jar = await cookies();
    const currentCookieValue = jar.get(DEMO_COOKIE_NAME)?.value;
    const result = await resetIsolatedDemoSession({
      userId: principal.id,
      authUserId: principal.authUserId,
      role: principal.role,
      authSessionId,
      currentCookieValue,
    });
    if (result.status === "conflict") {
      throw new HttpError(
        409,
        "DEMO_RESET_BLOCKED",
        "Cannot reset your demo sandbox while a consultation, live dictation, or document job is still active."
      );
    }
    if (result.status !== "ok") {
      throw new HttpError(503, "DEMO_PROVISION_UNAVAILABLE", "Unable to provision isolated demo sandbox.");
    }

    jar.set(DEMO_COOKIE_NAME, result.session.cookieValue, demoCookieOptions(result.session.expiresAt));
    return privateJson({
      isolated: true,
      sessionId: result.session.sessionId,
      workspaceId: result.session.workspaceId,
      expiresAt: result.session.expiresAt,
      idleExpiresAt: result.session.idleExpiresAt,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
