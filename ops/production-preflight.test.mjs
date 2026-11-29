import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { validateHostedEnvironment } from "../scripts/production-preflight.mjs";

const staging = {
  KIRANA_ENVIRONMENT: "staging",
  DEMO_MODE: "0",
  APP_ORIGIN: "https://staging.example.test",
  DATABASE_URL: "postgresql://kirana_web:fixture@db.example.test/kirana?sslmode=verify-full",
  DATABASE_MIGRATION_URL: "postgresql://migrator:fixture@db.example.test/kirana?sslmode=verify-full",
  AUTH_SESSION_KEY: randomBytes(32).toString("base64url"),
  SUPABASE_URL: "https://supabase.example.test",
  SUPABASE_ANON_KEY: "fixture-publishable",
  SUPABASE_STORAGE_KEY: "fixture-storage",
  SUPABASE_PRIVATE_BUCKET: "kirana-private",
  RAZORPAY_KEY_ID: "rzp_test_fixture",
  RAZORPAY_KEY_SECRET: "fixture-gateway-secret",
  RAZORPAY_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
  CRON_SECRET: randomBytes(32).toString("hex"),
};

test("accepts equivalent staging settings and checks test/live payment key separation", () => {
  assert.deepEqual(validateHostedEnvironment(staging), []);
  assert.match(validateHostedEnvironment({ ...staging, KIRANA_ENVIRONMENT: "production" }).join("\n"), /live mode/);
  assert.deepEqual(validateHostedEnvironment({
    ...staging, KIRANA_ENVIRONMENT: "production", RAZORPAY_KEY_ID: "rzp_live_fixture",
  }), []);
});

test("refuses demo mode, insecure database connections, weak keys and owner reuse", () => {
  const insecure = { ...staging,
    DEMO_MODE: "1",
    APP_ORIGIN: "http://example.test",
    DATABASE_URL: staging.DATABASE_URL.replace("verify-full", "require"),
    AUTH_SESSION_KEY: "marker-config-secret-never-print",
  };
  const messages = validateHostedEnvironment(insecure).join("\n");
  assert.match(messages, /DEMO_MODE/);
  assert.match(messages, /APP_ORIGIN/);
  assert.match(messages, /sslmode=verify-full/);
  assert.match(messages, /AUTH_SESSION_KEY/);
  assert.doesNotMatch(messages, /marker-config-secret-never-print|fixture@|fixture-gateway-secret/);
  assert.match(validateHostedEnvironment({ ...staging, DATABASE_MIGRATION_URL: staging.DATABASE_URL }).join("\n"), /distinct database users/);
  assert.match(validateHostedEnvironment({ ...staging, DATABASE_URL: staging.DATABASE_URL + "&sslmode=disable" }).join("\n"), /sslmode=verify-full/);
  assert.match(validateHostedEnvironment({ ...staging, NODE_TLS_REJECT_UNAUTHORIZED: "0" }).join("\n"), /TLS certificate verification/);
});

test("reports missing environment by variable name", () => {
  const messages = validateHostedEnvironment({}).join("\n");
  assert.match(messages, /AUTH_SESSION_KEY is required/);
  assert.match(messages, /RAZORPAY_WEBHOOK_SECRET is required/);
  assert.match(messages, /DATABASE_URL is required/);
});
