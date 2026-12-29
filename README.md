# avax-indexer

Live demo: [POC_DEMO_URL](POC_DEMO_URL)

Self-hosted, config-only event indexer for Avalanche C-Chain and EVM-compatible Avalanche L1s (formerly subnets). Point it at an RPC URL, contract addresses, and ABIs. It stores decoded events in PostgreSQL, backfills, handles changed blocks, and exposes REST, read-only GraphQL, and signed webhooks.

This repository is a small proof of concept for TypeScript teams that want to run their own indexer.

## What the demo shows

The Vercel app in `apps/web` is independent of the backend. It needs no database, wallet, API keys, or environment variables.

It can:

- Query two fixed public RPCs only: Avalanche C-Chain and Fuji
- Decode ERC-20 `Transfer` and `Approval` events for USDC and WAVAX presets
- Decode a custom contract if you paste an address and JSON ABI
- Filter, search, paginate, and export the current result
- Preview a webhook payload without sending it
- Simulate a changed block on a local browser copy only

The demo does **not** write to PostgreSQL, follow L1s, or deliver real webhooks. Live queries read at most 100 blocks per `eth_getLogs` request. If the live RPC fails, the page shows recorded sample data and the banner `Showing sample data because the live Avalanche RPC is unavailable.` Empty live results stay empty.

Sample events in `apps/web/public/sample-events.json` were recorded from the public RPCs on 2026-12-29.

## What the real indexer does

`apps/indexer` is a NestJS service that:

- Loads one or more chains from JSON config
- Checks `eth_chainId` at startup
- Polls behind the chain head, writes events idempotently, and stores checkpoints in the same transaction
- Backfills from an admin endpoint and resumes after restart
- Detects changed blocks by parent hash, rolls back, and reindexes
- Serves `GET /health`, `GET /status`, `GET /events`, and a read-only `POST /graphql`
- Delivers HMAC-SHA256 signed webhooks when `WEBHOOK_URL` and `WEBHOOK_SECRET` are set

## Comparison

This is a small self-hosted tool configured from contracts and ABIs. [Avalanche Data API](https://developers.avacloud.io/), [The Graph](https://thegraph.com/), [Goldsky](https://goldsky.com/), and [Ponder](https://ponder.sh/) remain good choices when you want a hosted API, a subgraph marketplace, managed pipelines, or a more complete TypeScript indexing framework.

## Ports

| Service | Host bind | Purpose |
| --- | --- | --- |
| Web demo | `3000` | Next.js app |
| Indexer | `127.0.0.1:3100` | REST, GraphQL, admin |
| PostgreSQL | `127.0.0.1:5433` | Indexer database |
| Sample webhook receiver | `127.0.0.1:3199` | Local development only |

## Generate secrets and start with Docker

```bash
openssl rand -hex 32   # POSTGRES_PASSWORD
openssl rand -hex 32   # ADMIN_TOKEN
cp .env.example .env
```

Edit `.env` and replace every `replace-with-...` placeholder with the generated values. Secrets must be at least 32 characters. `ADMIN_TOKEN` and `WEBHOOK_SECRET` must differ. Leave `WEBHOOK_URL` empty to disable webhooks.

```bash
docker compose up --build
docker compose logs -f indexer
```

Compose binds published ports to `127.0.0.1` and fails if `POSTGRES_PASSWORD` or `ADMIN_TOKEN` is missing. There are no default passwords.

Check health:

```bash
set -a
source .env
set +a
curl -sS http://127.0.0.1:3100/health
```

## Run without Docker

1. Start PostgreSQL and create a database and user.
2. Copy `.env.example` to `.env` and fill in real secrets. For a local database on the default port, set `POSTGRES_PORT=5432` or set `DATABASE_URL`.
3. Install, build, load the environment, migrate, and start:

```bash
npm ci
npm run build
set -a
source .env
set +a
npm run migrate -w apps/indexer
npm run start -w apps/indexer
```

The indexer refuses to start if `ADMIN_TOKEN`, `POSTGRES_PASSWORD`, or an enabled webhook secret is missing, shorter than 32 characters, or contains a placeholder such as `replace-with-`, `changeme`, or `example`.

## curl examples

```bash
set -a
source .env
set +a

curl -sS http://127.0.0.1:3100/health

curl -sS "http://127.0.0.1:3100/events?chain=avalanche-c-chain&event=Transfer&limit=20"

curl -sS -X POST http://127.0.0.1:3100/admin/backfill \
  -H "authorization: Bearer $ADMIN_TOKEN" \
  -H "content-type: application/json" \
  -d '{"chainId":43114,"fromBlock":104370000,"toBlock":104370100}'
```

Read-only GraphQL:

```bash
curl -sS http://127.0.0.1:3100/graphql \
  -H "content-type: application/json" \
  -d '{"query":"{ events(limit: 5) { eventName txHash blockNumber } }"}'
```

## Add an Avalanche L1

Use the same config shape as C-Chain. Only the RPC URL, chain ID, and contracts change:

```json
{
  "name": "my-avalanche-l1",
  "chainId": 12345,
  "rpcUrl": "https://rpc.example-l1.network",
  "startBlock": 0,
  "contracts": [
    {
      "name": "Token",
      "address": "0x0000000000000000000000000000000000000001",
      "abi": "erc20"
    }
  ]
}
```

Add that object to the `chains` array in `apps/indexer/config/indexer.json`. The service verifies `eth_chainId` and refuses a mismatch.

## Local webhook receiver

```bash
set -a
source .env
set +a
WEBHOOK_PORT=3199 npm run webhook-receiver -w apps/indexer
```

Set `WEBHOOK_URL=http://127.0.0.1:3199` and a distinct `WEBHOOK_SECRET`, then restart the indexer.

## Tests

```bash
npm run typecheck
npm test
```

Integration tests need PostgreSQL and do not use the public internet:

```bash
docker run --name avax-indexer-test-pg -e POSTGRES_PASSWORD=integration-test-password-32chars -e POSTGRES_USER=indexer -e POSTGRES_DB=indexer -p 127.0.0.1:5435:5432 -d postgres:16-alpine
TEST_DATABASE_URL=postgres://indexer:integration-test-password-32chars@127.0.0.1:5435/indexer npm run test:integration
```

## Web demo locally

```bash
npm run dev:web
```

Open http://localhost:3000.

## Deploy the demo on Vercel

1. Import `viktorlyt/avax-indexer`.
2. If Vercel suggests multiple services, choose **Import single project** for `apps/web`.
3. Set **Root Directory** to `apps/web`.
4. Framework preset: Next.js.
5. Enable access to files outside the root directory if the install step cannot see the root lockfile.
6. No environment variables are required. `metadataBase` uses `NEXT_PUBLIC_SITE_URL`, then Vercel's `VERCEL_PROJECT_PRODUCTION_URL`, then `http://localhost:3000`.

After the first deploy, replace `POC_DEMO_URL` at the top of this README and in `apps/web/lib/site.ts`.

## Optional proposal

`docs/proposal.pdf` can be added later. It is not part of this proof of concept.

## License

MIT
