export function demoMode() {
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
