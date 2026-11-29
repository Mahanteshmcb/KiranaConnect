import { z } from "zod";
import { completeEmailFlow, confirmPhone, requestPasswordRecovery, resendConfirmation, resendPhoneConfirmation,
  beginAuthenticatorSetup, setDemoRole, signIn, signOut, signUp, verifyAuthenticator } from "@/lib/auth";
import { demoMode } from "@/lib/config";
import { roles } from "@/lib/domain";
import { invariant } from "@/lib/errors";
import { failed, idempotencyKey, privateCache, readJson, sameOrigin } from "@/lib/http";

const email = z.email().max(254).transform(value => value.toLowerCase());
const optionalEmail = z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value,email.optional());
const newPassword = z.string().min(12).max(128);
const phone = z.string().trim().min(7).max(32);
const schema = z.discriminatedUnion("mode",[
  z.object({ mode:z.literal("demo"),role:z.enum(roles) }),
  z.object({ mode:z.literal("logout") }),
  z.object({ mode:z.literal("login"),identity:z.string().trim().min(1).max(254),password:z.string().min(1).max(200),otp:z.string().regex(/^\d{6}$/).optional() }),
  z.object({ mode:z.literal("register"),phone,email:optionalEmail,password:newPassword,name:z.string().trim().min(1).max(120) }),
  z.object({ mode:z.literal("confirm-phone"),phone,token:z.string().regex(/^\d{6}$/) }),
  z.object({ mode:z.literal("mfa-enroll") }),
  z.object({ mode:z.literal("mfa-verify"),factorId:z.uuid(),code:z.string().regex(/^\d{6}$/) }),
  z.object({ mode:z.literal("resend-phone-confirmation"),phone }),
  z.object({ mode:z.literal("recovery-request"),email }),
  z.object({ mode:z.literal("reset-password"),password:newPassword }),
  z.object({ mode:z.literal("confirm-email") }),
  z.object({ mode:z.literal("resend-confirmation"),email }),
]);

export async function POST(request: Request) {
  try {
    invariant(demoMode() || request.headers.get("origin"),403,"An origin is required for account requests.");
    sameOrigin(request);
    idempotencyKey(request);
    const input = schema.parse(await readJson(request,4096));
    switch (input.mode) {
      case "demo": await setDemoRole(input.role); break;
      case "logout": await signOut(); break;
      case "login": await signIn(input.identity,input.password,input.otp); break;
      case "register":
        return Response.json(await signUp(input.phone,input.email,input.password,input.name),{ headers:privateCache });
      case "confirm-phone": await confirmPhone(input.phone,input.token); break;
      case "mfa-enroll": return Response.json(await beginAuthenticatorSetup(),{ headers:privateCache });
      case "mfa-verify": await verifyAuthenticator(input.factorId,input.code); break;
      case "resend-phone-confirmation": await resendPhoneConfirmation(input.phone); break;
      case "recovery-request": await requestPasswordRecovery(input.email); break;
      case "reset-password": await completeEmailFlow("recovery",input.password); break;
      case "confirm-email": await completeEmailFlow("signup"); break;
      case "resend-confirmation": await resendConfirmation(input.email); break;
    }
    return Response.json({ ok:true },{ headers:privateCache });
  } catch (error) { return failed(error); }
}
