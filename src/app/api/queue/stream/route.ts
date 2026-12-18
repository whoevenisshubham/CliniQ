import { getSupabaseServerClient } from "@/lib/supabase-server";
import { resolvePrincipal } from "@/lib/server/auth/context";
import { errorResponse, HttpError } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Process-local SSE has been replaced by private Supabase Realtime Broadcast + bounded authenticated polling
 * (`useClinicRealtime`), because in-memory EventEmitter state cannot span serverless instances.
 */
export async function GET() {
  try {
    const client = await getSupabaseServerClient();
    await resolvePrincipal(client);
    throw new HttpError(
      410,
      "SSE_REPLACED_BY_POLLING",
      "Process-local SSE is retired. Use private Realtime Broadcast or bounded authenticated polling."
    );
  } catch (error) {
    return errorResponse(error);
  }
}
