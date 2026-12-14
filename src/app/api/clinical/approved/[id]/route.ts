import QRCode from "qrcode";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { resolvePrincipal } from "@/lib/server/auth/context";
import { id } from "@/lib/server/documents/service";
import { errorResponse, HttpError } from "@/lib/server/http";
import { approvedReport } from "@/lib/clinical/approved-report";
export async function GET(_req: Request, ctx: {
    params: Promise<{
        id: string;
    }>;
}) {
    try {
        const client = await getSupabaseServerClient();
        await resolvePrincipal(client);
        const versionId = id((await ctx.params).id);
        const r = await client.from("emr_versions").select("*").eq("id", versionId).maybeSingle();
        if (r.error)
            throw new HttpError(503, "CLINICAL_UNAVAILABLE", "Approved record unavailable.");
        if (!r.data)
            throw new HttpError(404, "NOT_FOUND", "Approved record unavailable.");
        const metadata=await client.rpc('clinical_print_metadata',{vid:versionId});
        if(metadata.error&&!['PGRST202','42883'].includes(metadata.error.code))throw new HttpError(503,'CLINICAL_UNAVAILABLE','Approved record metadata unavailable.');
        const verifyHash = (r.data.verification_hash ?? r.data.content_sha256 ?? null) as string | null;
        const origin = process.env.NEXT_PUBLIC_APP_URL || new URL(_req.url).origin;
        const qrDataUrl = verifyHash
          ? await QRCode.toDataURL(`${origin}/verify/${encodeURIComponent(verifyHash)}`, {
              width: 140,
              margin: 1,
            }).catch(() => null)
          : null;
        const html = approvedReport({
          ...r.data,
          verification_hash: verifyHash,
          qrDataUrl,
          metadata: metadata.error ? undefined : metadata.data,
        });
        const recheck = await client.from("emr_versions").select("id").eq("id", versionId).maybeSingle();
        if (recheck.error)
            throw new HttpError(503, "CLINICAL_UNAVAILABLE", "Approved record unavailable.");
        if (!recheck.data)
            throw new HttpError(404, "NOT_FOUND", "Approved record unavailable.");
        return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Disposition": 'inline; filename="approved-record.html"', "Cache-Control": "private, no-store", "Vary": "Cookie, Origin", "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", "X-Content-Type-Options": "nosniff" } });
    }
    catch (e) {
        return errorResponse(e);
    }
}
