import type { IndexerConfig } from "./config/load";
import type { SecretConfig } from "./config/secrets";
import type { Database } from "./db/pool";
import type { IndexerService } from "./indexer/service";
import type { WebhookWorker } from "./webhooks/worker";

export type Runtime = {
  db: Database;
  indexer: IndexerService;
  secrets: SecretConfig;
  config: IndexerConfig;
  webhooks: WebhookWorker | null;
};

export let runtime: Runtime | null = null;

export function setRuntime(next: Runtime | null): void {
  runtime = next;
}

export function getRuntime(): Runtime {
  if (!runtime) {
    throw new Error("Indexer runtime is not ready");
  }
  return runtime;
}
