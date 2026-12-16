import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { resolvePrincipal } from "@/lib/server/auth/context";
import {
  DEMO_COOKIE_NAME,
  getVerifiedAuthSessionId,
  isDemoAccountEmail,
  retireIsolatedDemoSession,
} from "@/lib/server/demo/session";
import { errorResponse, HttpError, privateJson, requireSameOrigin } from "@/lib/server/http";

interface CookieJarLike {
  get?: (name: string) => { value: string } | undefined;
  getAll?: () => { name: string; value: string }[];
  delete?: (name: string) => void;
}

async function readCookieJar(): Promise<CookieJarLike | null> {
  try {
    return (await cookies()) as unknown as CookieJarLike;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const client = await getSupabaseServerClient();
    const jar = await readCookieJar();
    const demoCookie =
      typeof jar?.get === "function"
        ? jar.get(DEMO_COOKIE_NAME)?.value
        : typeof jar?.getAll === "function"
          ? jar.getAll().find((c) => c.name === DEMO_COOKIE_NAME)?.value
          : undefined;

    if (demoCookie) {
      let principal: Awaited<ReturnType<typeof resolvePrincipal>> | null = null;
      try {
        principal = await resolvePrincipal(client);
      } catch (err) {
        if (err instanceof HttpError && err.status !== 401) {
          throw err;
        }
      }
      if (principal && isDemoAccountEmail(principal.email)) {
        const authSessionId = await getVerifiedAuthSessionId(client, principal.authUserId);
        const retired = await retireIsolatedDemoSession({
          userId: principal.id,
          cookieValue: demoCookie,
          authSessionId,
        });
        if (!retired.retired && retired.reason === "RETIRE_RPC_FAILED") {
          throw new HttpError(503, "SIGNOUT_FAILED", "Demo session retirement could not be completed. Try again.");
        }
      }
    }

    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) throw new HttpError(503, "SIGNOUT_FAILED", "Sign-out could not be completed. Try again.");
    jar?.delete?.("nexusmd_session");
    jar?.delete?.(DEMO_COOKIE_NAME);
    return privateJson({ data: { signedOut: true }, meta: { requestId: crypto.randomUUID() } });
  } catch (error) { return errorResponse(error); }
}
