import { BadRequestException, Body, Controller, HttpCode, Post } from "@nestjs/common";
import { buildSchema, graphql } from "graphql";
import { getRuntime } from "../runtime";

const schema = buildSchema(`
  type Event {
    id: String
    chainId: String
    blockNumber: String
    txHash: String
    eventName: String
    contractAddress: String
    args: String
  }

  type Query {
    events(chainId: Int, contract: String, event: String, limit: Int): [Event]
  }
`);

@Controller()
export class GraphqlController {
  @Post("graphql")
  @HttpCode(200)
  async query(@Body() body: { query?: string; variables?: Record<string, unknown> }) {
    if (!body?.query) {
      throw new BadRequestException("query is required");
    }
    if (/\bmutation\b/i.test(body.query)) {
      throw new BadRequestException("GraphQL is read-only");
    }
    const { db } = getRuntime();
    const root = {
      events: async (args: {
        chainId?: number;
        contract?: string;
        event?: string;
        limit?: number;
      }) => {
        const limit = Math.min(100, Math.max(1, args.limit ?? 20));
        const values: unknown[] = [];
        const where: string[] = [];
        if (args.chainId) {
          values.push(args.chainId);
          where.push(`chain_id = $${values.length}`);
        }
        if (args.contract) {
          values.push(args.contract.toLowerCase());
          where.push(`contract_address = $${values.length}`);
        }
        if (args.event) {
          values.push(args.event);
          where.push(`event_name = $${values.length}`);
        }
        values.push(limit);
        const result = await db.pool.query(
          `SELECT id, chain_id, block_number, tx_hash, event_name, contract_address, args
           FROM events
           ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
           ORDER BY block_number DESC, id DESC
           LIMIT $${values.length}`,
          values,
        );
        return result.rows.map((row) => ({
          id: String(row.id),
          chainId: String(row.chain_id),
          blockNumber: String(row.block_number),
          txHash: row.tx_hash,
          eventName: row.event_name,
          contractAddress: row.contract_address,
          args: JSON.stringify(row.args),
        }));
      },
    };
    return graphql({
      schema,
      source: body.query,
      rootValue: root,
      variableValues: body.variables,
    });
  }
}
