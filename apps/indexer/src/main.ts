import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { databaseUrlFromEnv, loadIndexerConfig } from "./config/load";
import { loadSecrets } from "./config/secrets";
import { migrate } from "./db/migrate";
import { Database } from "./db/pool";
import { IndexerService } from "./indexer/service";
import { setRuntime } from "./runtime";
import { WebhookWorker } from "./webhooks/worker";

async function bootstrap() {
  const secrets = loadSecrets();
  const config = loadIndexerConfig();
  const db = new Database(databaseUrlFromEnv());
  const indexer = new IndexerService(db, config, secrets.webhooksEnabled);
  const webhooks =
    secrets.webhooksEnabled && secrets.webhookSecret && process.env.WEBHOOK_URL
      ? new WebhookWorker(db, process.env.WEBHOOK_URL, secrets.webhookSecret)
      : null;

  setRuntime({ db, indexer, secrets, config, webhooks });

  const tryReady = async () => {
    if (!(await db.ping())) return;
    try {
      await migrate(db);
      await indexer.persistConfig();
      await indexer.verifyChains();
    } catch (error) {
      const message = error instanceof Error ? error.message : "startup failed";
      if (message.includes("Chain ID mismatch")) {
        console.error(message);
        process.exitCode = 1;
        throw error;
      }
      console.error("Indexer startup is waiting for PostgreSQL or RPC");
    }
  };

  await tryReady();
  indexer.start();
  webhooks?.start();

  const retry = setInterval(() => {
    void tryReady();
  }, 5000);

  const app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
  const port = Number(process.env.PORT ?? 3100);
  await app.listen(port, "0.0.0.0");
  console.log(`Indexer listening on ${port}`);

  const shutdown = async () => {
    clearInterval(retry);
    await indexer.stop();
    await webhooks?.stop();
    await app.close();
    await db.close();
    setRuntime(null);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

bootstrap().catch((error) => {
  console.error(error instanceof Error ? error.message : "Indexer failed to start");
  process.exit(1);
});
