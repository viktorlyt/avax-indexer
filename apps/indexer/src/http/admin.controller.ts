import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { getRuntime } from "../runtime";
import { AdminGuard } from "./admin.guard";

const backfillSchema = z.object({
  chainId: z.number().int().positive(),
  fromBlock: z.number().int().nonnegative(),
  toBlock: z.number().int().nonnegative(),
});

@Controller("admin")
@UseGuards(AdminGuard)
export class AdminController {
  @Post("backfill")
  async backfill(@Body() body: unknown) {
    const parsed = backfillSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Invalid backfill request");
    }
    if (parsed.data.toBlock < parsed.data.fromBlock) {
      throw new BadRequestException("toBlock must be greater than or equal to fromBlock");
    }
    const { db, indexer, config } = getRuntime();
    if (!(await db.ping())) {
      throw new ConflictException("Database unavailable");
    }
    const chain = config.chains.find((item) => item.chainId === parsed.data.chainId);
    if (!chain) {
      throw new NotFoundException("Unknown chain");
    }
    const id = await indexer.createBackfill(
      parsed.data.chainId,
      parsed.data.fromBlock,
      parsed.data.toBlock,
    );
    return { id, status: "pending" };
  }

  @Get("backfill/:id")
  async backfillStatus(@Param("id") id: string) {
    const { db } = getRuntime();
    const result = await db.pool.query("SELECT * FROM backfill_jobs WHERE id = $1", [id]);
    if (!result.rows[0]) {
      throw new NotFoundException("Backfill job not found");
    }
    return result.rows[0];
  }

  @Post("poll")
  async poll() {
    await getRuntime().indexer.pollAll();
    await getRuntime().indexer.runBackfillJobs();
    return { ok: true };
  }
}
