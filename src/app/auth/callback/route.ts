import { getSupabaseServerClient } from "@/lib/supabase-server";
import { completeCallback, validateCallback } from "@/lib/server/auth/callback";
import { errorResponse } from "@/lib/server/http";

export async function GET(request:Request) {
  try {
    const input=validateCallback(request);
    const target=await completeCallback(await getSupabaseServerClient(),input.code,input.next);
    const completion=new URL('/auth/complete',process.env.APP_ORIGIN);completion.searchParams.set('next',target);
    return new Response(null,{status:303,headers:{Location:completion.href,"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","Vary":"Cookie"}});
  } catch(error) {
    const appOrigin = process.env.APP_ORIGIN || process.env.NEXT_PUBLIC_APP_URL;
    if (appOrigin) {
      const errUrl = new URL("/login", appOrigin);
      const msg = error instanceof Error ? error.message : "Google sign-in could not be completed.";
      errUrl.searchParams.set("oauth_error", msg);
      return new Response(null, {
        status: 303,
        headers: {
          Location: errUrl.href,
          "Cache-Control": "private, no-store",
          "Referrer-Policy": "no-referrer",
          Vary: "Cookie",
        },
      });
    }
    const response=errorResponse(error);response.headers.set("Referrer-Policy","no-referrer");return response;
  }
}
