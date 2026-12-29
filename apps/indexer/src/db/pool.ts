import { Pool, type PoolClient } from "pg";

export class Database {
  readonly pool: Pool;
  healthy = false;
  private closed = false;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 8,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    });
    this.pool.on("error", () => {
      this.healthy = false;
      console.error("PostgreSQL idle client error");
    });
  }

  async ping(): Promise<boolean> {
    if (this.closed) return false;
    try {
      await this.pool.query("SELECT 1");
      this.healthy = true;
      return true;
    } catch {
      this.healthy = false;
      console.error("PostgreSQL is unavailable");
      return false;
    }
  }

  async withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.pool.end();
  }
}
