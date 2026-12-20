-- Зээлийн апп MVP: өгөгдлийн сангийн бүтэц. Сервер асах бүрт ажиллана (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS tenants (
  id            SERIAL PRIMARY KEY,
  slug          TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  color         TEXT NOT NULL DEFAULT '#0f766e',
  monthly_rate  NUMERIC(5,2) NOT NULL DEFAULT 3.2,   -- сарын хүү, %
  max_dti       NUMERIC(5,2) NOT NULL DEFAULT 60,    -- өр/орлогын дээд хязгаар, %
  min_amount    BIGINT NOT NULL DEFAULT 100000,
  max_amount    BIGINT NOT NULL DEFAULT 5000000,
  terms         INT[] NOT NULL DEFAULT '{3,6,9,12}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admins (
  id            SERIAL PRIMARY KEY,
  tenant_id     INT NOT NULL REFERENCES tenants(id),
  email         TEXT NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);

CREATE TABLE IF NOT EXISTS borrowers (
  id             SERIAL PRIMARY KEY,
  tenant_id      INT NOT NULL REFERENCES tenants(id),
  phone          TEXT NOT NULL,
  name           TEXT,
  register_no    TEXT,
  income         BIGINT,
  other_debt     BIGINT NOT NULL DEFAULT 0,
  kyc_status     TEXT NOT NULL DEFAULT 'none',   -- none | submitted | verified | rejected
  id_image       BYTEA,
  id_image_type  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, phone)
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id          SERIAL PRIMARY KEY,
  tenant_id   INT NOT NULL REFERENCES tenants(id),
  phone       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  attempts    INT NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  used        BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS otp_lookup ON otp_codes (tenant_id, phone, created_at DESC);

CREATE TABLE IF NOT EXISTS loans (
  id                    SERIAL PRIMARY KEY,
  tenant_id             INT NOT NULL REFERENCES tenants(id),
  borrower_id           INT NOT NULL REFERENCES borrowers(id),
  amount                BIGINT NOT NULL,
  term                  INT NOT NULL,
  monthly_rate          NUMERIC(5,2) NOT NULL,
  monthly_payment       BIGINT NOT NULL,
  dti                   NUMERIC(6,2) NOT NULL,
  score                 INT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending', -- pending | declined | active | closed
  contract_text         TEXT NOT NULL,
  contract_accepted_at  TIMESTAMPTZ NOT NULL,
  contract_ip           TEXT,
  decided_by            INT REFERENCES admins(id),
  decided_at            TIMESTAMPTZ,
  decline_reason        TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loans_tenant ON loans (tenant_id, status);

CREATE TABLE IF NOT EXISTS installments (
  id           SERIAL PRIMARY KEY,
  loan_id      INT NOT NULL REFERENCES loans(id),
  n            INT NOT NULL,
  due_date     DATE NOT NULL,
  amount       BIGINT NOT NULL,
  paid_amount  BIGINT NOT NULL DEFAULT 0,
  paid_at      TIMESTAMPTZ,
  UNIQUE (loan_id, n)
);

CREATE TABLE IF NOT EXISTS payments (
  id              SERIAL PRIMARY KEY,
  tenant_id       INT NOT NULL REFERENCES tenants(id),
  loan_id         INT NOT NULL REFERENCES loans(id),
  installment_id  INT NOT NULL REFERENCES installments(id),
  amount          BIGINT NOT NULL,
  provider        TEXT NOT NULL,          -- mock | qpay
  provider_ref    TEXT,                   -- QPay invoice_id
  qr_text         TEXT,
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | paid
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at         TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          SERIAL PRIMARY KEY,
  tenant_id   INT NOT NULL REFERENCES tenants(id),
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  detail      JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- QPay-ийн QR зураг, банкны линкүүдийг хадгална
ALTER TABLE payments ADD COLUMN IF NOT EXISTS qr_image TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS urls JSONB;
