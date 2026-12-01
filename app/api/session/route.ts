import { z } from "zod";
import { changeOwnPassword, completeEmailFlow, completePhonePasswordRecovery, confirmPhone, declineEmailSignup, requestLoginOtp, requestPasswordRecovery,
  requestPhonePasswordRecovery, resendConfirmation, resendPhoneConfirmation, beginAuthenticatorSetup,
  setDemoRole, signIn, signOut, signUp, updateOwnProfile, verifyAuthenticator, verifyLoginOtp } from "@/lib/auth";
import { demoMode } from "@/lib/config";
import { roles } from "@/lib/domain";
import { invariant } from "@/lib/errors";
import { failed, idempotencyKey, privateCache, readJson, sameOrigin } from "@/lib/http";

const email = z.email().max(254).transform(value => value.toLowerCase());
const newPassword = z.string().min(12).max(128);
const phone = z.string().trim().min(7).max(32);
const schema = z.discriminatedUnion("mode",[
  z.object({ mode:z.literal("demo"),role:z.enum(roles) }),
  z.object({ mode:z.literal("logout") }),
  z.object({ mode:z.literal("login"),identity:z.string().trim().min(1).max(254),password:z.string().min(1).max(200),otp:z.string().regex(/^\d{6}$/).optional() }),
  z.object({ mode:z.literal("otp-request"),channel:z.enum(["phone","email"]),identity:z.string().trim().min(1).max(254) }),
  z.object({ mode:z.literal("otp-verify"),channel:z.enum(["phone","email"]),identity:z.string().trim().min(1).max(254),
    token:z.string().regex(/^\d{6}$/),authenticatorCode:z.string().regex(/^\d{6}$/).optional() }),
  z.object({ mode:z.literal("register"),phone,email,password:newPassword,name:z.string().trim().min(1).max(120) }),
  z.object({ mode:z.literal("confirm-phone"),phone,token:z.string().regex(/^\d{6}$/) }),
  z.object({ mode:z.literal("mfa-enroll") }),
  z.object({ mode:z.literal("mfa-verify"),factorId:z.uuid(),code:z.string().regex(/^\d{6}$/) }),
  z.object({ mode:z.literal("resend-phone-confirmation"),phone }),
  z.object({ mode:z.literal("recovery-request"),email }),
  z.object({ mode:z.literal("phone-recovery-request"),phone }),
  z.object({ mode:z.literal("phone-reset-password"),phone,token:z.string().regex(/^\d{6}$/),password:newPassword }),
  z.object({ mode:z.literal("reset-password"),password:newPassword }),
  z.object({ mode:z.literal("confirm-email"),type:z.enum(["signup","email_change"]) }),
  z.object({ mode:z.literal("decline-email") }),
  z.object({ mode:z.literal("resend-confirmation"),email }),
  z.object({ mode:z.literal("profile-update"),name:z.string().trim().min(1).max(120),email,phone }),
  z.object({ mode:z.literal("password-change"),password:newPassword }),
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
      case "otp-request": await requestLoginOtp(input.channel,input.identity); break;
      case "otp-verify": await verifyLoginOtp(input.channel,input.identity,input.token,input.authenticatorCode); break;
      case "register":
        return Response.json(await signUp(input.email,input.phone,input.password,input.name),{ headers:privateCache });
      case "confirm-phone": return Response.json(await confirmPhone(input.phone,input.token),{ headers:privateCache });
      case "mfa-enroll": return Response.json(await beginAuthenticatorSetup(),{ headers:privateCache });
      case "mfa-verify": await verifyAuthenticator(input.factorId,input.code); break;
      case "resend-phone-confirmation": await resendPhoneConfirmation(input.phone); break;
      case "recovery-request": await requestPasswordRecovery(input.email); break;
      case "phone-recovery-request": await requestPhonePasswordRecovery(input.phone); break;
      case "phone-reset-password": await completePhonePasswordRecovery(input.phone,input.token,input.password); break;
      case "reset-password": await completeEmailFlow("recovery",input.password); break;
      case "confirm-email": await completeEmailFlow(input.type); break;
      case "decline-email": await declineEmailSignup(); break;
      case "resend-confirmation": await resendConfirmation(input.email); break;
      case "profile-update": return Response.json(await updateOwnProfile(input),{ headers:privateCache });
      case "password-change": await changeOwnPassword(input.password); break;
    }
    return Response.json({ ok:true },{ headers:privateCache });
  } catch (error) { return failed(error); }
}
