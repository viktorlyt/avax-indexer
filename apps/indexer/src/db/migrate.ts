import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Database } from "./pool";

export async function migrate(db: Database): Promise<void> {
  const sql = readFileSync(join(__dirname, "../../migrations/001_init.sql"), "utf8");
  await db.pool.query(sql);
}
