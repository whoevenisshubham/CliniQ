import { cookies } from "next/headers";
import { errorResponse, HttpError, privateJson, requireSameOrigin } from "@/lib/server/http";
import { requireAuthContext } from "@/lib/server/scope";
import {
  DEMO_COOKIE_NAME,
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
      return privateJson({ isolated: false, demo: true, workspaceId: principal.memberships?.[0]?.workspace_id ?? null });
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
    const jar = await cookies();
    const currentCookieValue = jar.get(DEMO_COOKIE_NAME)?.value;
    const rotated = await resetIsolatedDemoSession({
      userId: principal.id,
      authUserId: principal.authUserId,
      role: principal.role,
      currentCookieValue,
    });
    if (!rotated) {
      throw new HttpError(503, "DEMO_PROVISION_UNAVAILABLE", "Unable to provision isolated demo sandbox.");
    }

    const res = privateJson({
      isolated: true,
      sessionId: rotated.sessionId,
      workspaceId: rotated.workspaceId,
      expiresAt: rotated.expiresAt,
      idleExpiresAt: rotated.idleExpiresAt,
    });
    res.cookies.set(DEMO_COOKIE_NAME, rotated.cookieValue, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.APP_ORIGIN?.startsWith("https://") ?? false,
      path: "/",
      maxAge: 120 * 60,
    });
    return res;
  } catch (error) {
    return errorResponse(error);
  }
}
