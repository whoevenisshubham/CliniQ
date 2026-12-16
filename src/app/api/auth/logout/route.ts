import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { DEMO_COOKIE_NAME } from "@/lib/server/demo/session";
import { errorResponse, HttpError, privateJson, requireSameOrigin } from "@/lib/server/http";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const client = await getSupabaseServerClient();
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) throw new HttpError(503, "SIGNOUT_FAILED", "Sign-out could not be completed. Try again.");
    const jar = await cookies();
    jar.delete("nexusmd_session");
    jar.delete(DEMO_COOKIE_NAME);
    return privateJson({ data: { signedOut: true }, meta: { requestId: crypto.randomUUID() } });
  } catch (error) { return errorResponse(error); }
}
