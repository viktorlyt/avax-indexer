import { Controller, Get, Res } from "@nestjs/common";
import type { Response } from "express";
import { getRuntime } from "../runtime";

@Controller()
export class HealthController {
  @Get("health")
  async health(@Res() res: Response) {
    const ok = await getRuntime().db.ping();
    if (!ok) {
      return res.status(503).json({ status: "unavailable", database: false });
    }
    return res.status(200).json({ status: "ok", database: true });
  }

  @Get("status")
  async status(@Res() res: Response) {
    const { db, config } = getRuntime();
    const ok = await db.ping();
    if (!ok) {
      return res.status(503).json({ status: "unavailable", database: false });
    }
    const chains = await db.pool.query(
      `SELECT c.name, c.chain_id, c.status, c.last_error, cp.block_number, cp.block_hash
       FROM chains c
       LEFT JOIN checkpoints cp ON cp.chain_id = c.chain_id
       ORDER BY c.chain_id`,
    );
    const jobs = await db.pool.query(
      `SELECT id, chain_id, from_block, to_block, cursor_block, status
       FROM backfill_jobs ORDER BY created_at DESC LIMIT 20`,
    );
    return res.status(200).json({
      status: "ok",
      database: true,
      configuredChains: config.chains.map((chain) => ({
        name: chain.name,
        chainId: chain.chainId,
      })),
      chains: chains.rows,
      backfillJobs: jobs.rows,
    });
  }
}
