import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { resolvePrincipal } from "@/lib/server/auth/context";
import { DEMO_COOKIE_NAME, isDemoAccountEmail, retireIsolatedDemoSession } from "@/lib/server/demo/session";
import { errorResponse, HttpError, privateJson, requireSameOrigin } from "@/lib/server/http";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const client = await getSupabaseServerClient();
    const jar = await cookies();
    const demoCookie = jar.get(DEMO_COOKIE_NAME)?.value;

    if (demoCookie) {
      try {
        const principal = await resolvePrincipal(client);
        if (isDemoAccountEmail(principal.email)) {
          await retireIsolatedDemoSession({ userId: principal.id, cookieValue: demoCookie });
        }
      } catch {
        // Best-effort retirement even if demo session was already expired or invalid
      }
    }

    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) throw new HttpError(503, "SIGNOUT_FAILED", "Sign-out could not be completed. Try again.");
    jar.delete("nexusmd_session");
    jar.delete(DEMO_COOKIE_NAME);
    return privateJson({ data: { signedOut: true }, meta: { requestId: crypto.randomUUID() } });
  } catch (error) { return errorResponse(error); }
}
