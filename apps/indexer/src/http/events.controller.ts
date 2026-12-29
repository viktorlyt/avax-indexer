import {
  BadRequestException,
  Controller,
  Get,
  Query,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
import { getRuntime } from "../runtime";

const querySchema = z.object({
  chain: z.string().optional(),
  contract: z.string().optional(),
  event: z.string().optional(),
  address: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.string().optional(),
});

const POSTGRES_BIGINT_MAX = 9223372036854775807n;

function assertCursorPart(value: string) {
  if (BigInt(value) > POSTGRES_BIGINT_MAX) {
    throw new BadRequestException("Invalid cursor");
  }
}

@Controller()
export class EventsController {
  @Get("events")
  async list(@Query() query: Record<string, string | undefined>) {
    const parsed = querySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException("Invalid query");
    }
    const { db } = getRuntime();
    if (!(await db.ping())) {
      throw new ServiceUnavailableException("Database unavailable");
    }

    let limit = 20;
    if (parsed.data.limit !== undefined) {
      if (!/^[0-9]+$/.test(parsed.data.limit)) {
        throw new BadRequestException("limit must be an integer");
      }
      limit = Number(parsed.data.limit);
      if (!Number.isInteger(limit) || limit < 1) {
        throw new BadRequestException("limit must be an integer");
      }
      limit = Math.min(100, limit);
    }
    const values: unknown[] = [];
    const where: string[] = [];

    if (parsed.data.chain) {
      values.push(parsed.data.chain);
      where.push(`(c.name = $${values.length} OR e.chain_id::text = $${values.length})`);
    }
    if (parsed.data.contract) {
      values.push(parsed.data.contract.toLowerCase());
      where.push(`e.contract_address = $${values.length}`);
    }
    if (parsed.data.event) {
      values.push(parsed.data.event);
      where.push(`e.event_name = $${values.length}`);
    }
    if (parsed.data.address) {
      values.push(`%${parsed.data.address.toLowerCase()}%`);
      where.push(`e.args::text ILIKE $${values.length}`);
    }
    if (parsed.data.cursor) {
      try {
        const decoded = Buffer.from(parsed.data.cursor, "base64url").toString("utf8");
        if (!/^\d+:\d+$/.test(decoded)) {
          throw new BadRequestException("Invalid cursor");
        }
        const [block, id] = decoded.split(":");
        assertCursorPart(block);
        assertCursorPart(id);
        values.push(block, id);
        where.push(`(e.block_number, e.id) < ($${values.length - 1}::bigint, $${values.length}::bigint)`);
      } catch (error) {
        if (error instanceof BadRequestException) throw error;
        throw new BadRequestException("Invalid cursor");
      }
    }

    values.push(limit + 1);
    const sql = `
      SELECT e.id, e.chain_id, e.block_number, e.block_hash, e.tx_hash, e.log_index,
             e.contract_address, e.event_name, e.args, e.correlation_id, c.name AS chain_name
      FROM events e
      LEFT JOIN chains c ON c.chain_id = e.chain_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY e.block_number DESC, e.id DESC
      LIMIT $${values.length}
    `;
    const result = await db.pool.query(sql, values);
    const rows = result.rows.slice(0, limit);
    const extra = result.rows[limit];
    const nextCursor = extra
      ? Buffer.from(`${rows[rows.length - 1].block_number}:${rows[rows.length - 1].id}`).toString(
          "base64url",
        )
      : null;
    return { events: rows, nextCursor };
  }
}
