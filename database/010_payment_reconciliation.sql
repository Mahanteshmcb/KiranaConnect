ALTER TABLE payments
  ADD COLUMN reconcile_at timestamptz DEFAULT now(),
  ADD COLUMN reconcile_attempts int NOT NULL DEFAULT 0 CHECK (reconcile_attempts >= 0),
  ADD COLUMN reconcile_error text;

ALTER TABLE refunds
  ADD COLUMN reconcile_at timestamptz DEFAULT now(),
  ADD COLUMN reconcile_attempts int NOT NULL DEFAULT 0 CHECK (reconcile_attempts >= 0),
  ADD COLUMN reconcile_error text;

CREATE INDEX payments_reconcile_due ON payments (reconcile_at, created_at, id)
  WHERE reconcile_at IS NOT NULL AND gateway = 'razorpay' AND gateway_order_id IS NOT NULL
    AND status IN ('pending','failed');

CREATE INDEX refunds_reconcile_due ON refunds (reconcile_at, created_at, id)
  WHERE reconcile_at IS NOT NULL AND status IN ('queued','processing');

CREATE TABLE payment_reconciliation_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES payments(id),
  kind text NOT NULL CHECK (kind IN ('duplicate_capture','provider_refund_unlinked','provider_refund_failed')),
  provider_reference text NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  UNIQUE (kind, provider_reference)
);

CREATE INDEX payment_incidents_unacknowledged ON payment_reconciliation_incidents (created_at)
  WHERE acknowledged_at IS NULL;

ALTER TABLE payment_reconciliation_incidents ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON payment_reconciliation_incidents TO kirana_runtime;
CREATE POLICY payment_incidents_admin_read ON payment_reconciliation_incidents
  FOR SELECT TO kirana_runtime USING (kirana_role() = 'admin');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON payment_reconciliation_incidents FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON payment_reconciliation_incidents FROM authenticated;
  END IF;
END $$;
