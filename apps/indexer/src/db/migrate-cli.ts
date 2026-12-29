import { loadSecrets } from "../config/secrets";
import { databaseUrlFromEnv } from "../config/load";
import { migrate } from "./migrate";
import { Database } from "./pool";

async function main() {
  loadSecrets();
  const db = new Database(databaseUrlFromEnv());
  try {
    const ok = await db.ping();
    if (!ok) {
      throw new Error("PostgreSQL is unavailable");
    }
    await migrate(db);
    console.log("Migrations applied");
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Migration failed");
  process.exitCode = 1;
});
