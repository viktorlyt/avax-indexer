CREATE TABLE IF NOT EXISTS chains (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  chain_id BIGINT NOT NULL UNIQUE,
  rpc_url TEXT NOT NULL,
  start_block BIGINT NOT NULL,
  confirmations INTEGER NOT NULL DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'running',
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checkpoints (
  chain_id BIGINT PRIMARY KEY,
  block_number BIGINT NOT NULL,
  block_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contracts (
  id SERIAL PRIMARY KEY,
  chain_id BIGINT NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  abi JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (chain_id, address)
);

CREATE TABLE IF NOT EXISTS blocks (
  chain_id BIGINT NOT NULL,
  block_number BIGINT NOT NULL,
  block_hash TEXT NOT NULL,
  parent_hash TEXT NOT NULL,
  timestamp BIGINT,
  PRIMARY KEY (chain_id, block_number)
);

CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  chain_id BIGINT NOT NULL,
  block_number BIGINT NOT NULL,
  block_hash TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  contract_address TEXT NOT NULL,
  event_name TEXT NOT NULL,
  args JSONB NOT NULL,
  correlation_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (chain_id, block_hash, tx_hash, log_index)
);

CREATE INDEX IF NOT EXISTS events_chain_block_idx ON events (chain_id, block_number DESC, id DESC);
CREATE INDEX IF NOT EXISTS events_contract_idx ON events (contract_address);
CREATE INDEX IF NOT EXISTS events_name_idx ON events (event_name);

CREATE TABLE IF NOT EXISTS backfill_jobs (
  id UUID PRIMARY KEY,
  chain_id BIGINT NOT NULL,
  from_block BIGINT NOT NULL,
  to_block BIGINT NOT NULL,
  cursor_block BIGINT NOT NULL,
  status TEXT NOT NULL,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  correlation_id UUID,
  chain_id BIGINT,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_outbox (
  id UUID PRIMARY KEY,
  event_id BIGINT,
  correlation_id UUID,
  payload JSONB NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id BIGSERIAL PRIMARY KEY,
  outbox_id UUID NOT NULL REFERENCES webhook_outbox(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL,
  status_code INTEGER,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
