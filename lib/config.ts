export function demoMode() {
  if (process.env.KIRANA_ENVIRONMENT === "demo") {
    if (process.env.DEMO_MODE !== "1" || process.env.DATABASE_URL || process.env.DATABASE_MIGRATION_URL ||
        process.env.PAYMENT_MODE !== "demo") {
      throw new Error("Hosted demo requires demo mode, simulated payments, and no hosted database.");
    }
    return true;
  }
  if (process.env.KIRANA_ENVIRONMENT || process.env.NETLIFY === "true") return false;
  const configured = process.env.DEMO_MODE;
  if (configured === "0") return false;
  if (configured === "1") return true;
  return !process.env.DATABASE_URL && process.env.NODE_ENV !== "production" && !process.env.KIRANA_ENVIRONMENT;
}

export function requireEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing configuration: ${name}`);
  return value;
}

export type PaymentMode = "demo" | "razorpay" | "disabled";

export function paymentMode():PaymentMode {
  const configured = process.env.PAYMENT_MODE;
  if (configured === undefined) return demoMode() ? "demo" : "disabled";
  if (configured === "demo" || configured === "razorpay" || configured === "disabled") return configured;
  throw new Error("PAYMENT_MODE must be demo, razorpay, or disabled.");
}
