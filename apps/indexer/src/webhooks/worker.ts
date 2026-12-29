import { createHmac } from "node:crypto";
import type { Database } from "../db/pool";

export class WebhookWorker {
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly db: Database,
    private readonly url: string,
    private readonly secret: string,
  ) {}

  start(): void {
    this.stopped = false;
    const tick = async () => {
      if (this.stopped) return;
      this.inflight = this.deliverOnce().catch(() => {
        console.error("Webhook worker failed");
      });
      await this.inflight;
      this.inflight = null;
      if (!this.stopped) {
        this.timer = setTimeout(tick, 2000);
      }
    };
    this.timer = setTimeout(tick, 50);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inflight) {
      await this.inflight;
    }
  }

  sign(body: string): string {
    return createHmac("sha256", this.secret).update(body).digest("hex");
  }

  async deliverOnce(): Promise<void> {
    if (!(await this.db.ping())) return;
    const pending = await this.db.pool.query<{
      id: string;
      payload: unknown;
      attempts: number;
    }>(
      `SELECT id, payload, attempts FROM webhook_outbox
       WHERE status = 'pending' AND next_attempt_at <= now()
       ORDER BY created_at ASC LIMIT 10`,
    );
    for (const row of pending.rows) {
      const body = JSON.stringify(row.payload);
      const attempt = row.attempts + 1;
      try {
        const response = await fetch(this.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-avax-indexer-signature": this.sign(body),
          },
          body,
        });
        await this.db.pool.query(
          `INSERT INTO webhook_deliveries (outbox_id, attempt, status_code)
           VALUES ($1,$2,$3)`,
          [row.id, attempt, response.status],
        );
        if (response.ok) {
          await this.db.pool.query(
            "UPDATE webhook_outbox SET status = 'delivered', attempts = $2 WHERE id = $1",
            [row.id, attempt],
          );
        } else {
          await this.scheduleRetry(row.id, attempt, `HTTP ${response.status}`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "delivery failed";
        await this.db.pool.query(
          `INSERT INTO webhook_deliveries (outbox_id, attempt, error)
           VALUES ($1,$2,$3)`,
          [row.id, attempt, message],
        );
        await this.scheduleRetry(row.id, attempt, message);
      }
    }
  }

  private async scheduleRetry(id: string, attempt: number, error: string): Promise<void> {
    if (attempt >= 8) {
      await this.db.pool.query(
        "UPDATE webhook_outbox SET status = 'failed', attempts = $2, last_error = $3 WHERE id = $1",
        [id, attempt, error],
      );
      return;
    }
    const delaySeconds = Math.min(300, 2 ** attempt);
    await this.db.pool.query(
      `UPDATE webhook_outbox
       SET attempts = $2, last_error = $3, next_attempt_at = now() + ($4 || ' seconds')::interval
       WHERE id = $1`,
      [id, attempt, error, String(delaySeconds)],
    );
  }
}
