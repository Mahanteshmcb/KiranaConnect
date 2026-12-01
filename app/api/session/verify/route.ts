import { beginEmailFlow } from "@/lib/auth";
import { appOrigin, validEmailToken } from "@/lib/auth-credentials";
import { demoMode } from "@/lib/config";
import { failed, privateCache } from "@/lib/http";

export async function GET(request:Request) {
  if (demoMode()) return new Response(null,{ status:404,headers:privateCache });
  try {
    const query = new URL(request.url).searchParams;
    const type = query.get("type");
    const tokenHash = query.get("token_hash");
    const path = type === "recovery" ? "/account/reset" : "/account/confirm";
    const destination = new URL(path,appOrigin());
    if ((type === "signup" || type === "recovery" || type === "email_change") && validEmailToken(tokenHash)) {
      await beginEmailFlow(type,tokenHash);
      if (type === "email_change") destination.searchParams.set("emailChange","1");
    }
    else destination.searchParams.set("invalid","1");
    return new Response(null,{ status:303,headers:{
      ...privateCache,location:destination.toString(),"referrer-policy":"no-referrer",
    } });
  } catch (error) { return failed(error); }
}
