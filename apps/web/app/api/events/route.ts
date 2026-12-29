import { NextResponse } from "next/server";
import { decodeLogs, defaultErc20Abi, normalizeAddress, validateAbi } from "@/lib/decode";
import { latestRange } from "@/lib/chunk";
import { liveBanner, loadSamplePayload, type EventsPayload } from "@/lib/fallback";
import { NETWORKS, PRESETS, type NetworkId } from "@/lib/networks";
import {
  EVENTS_DEADLINE_MS,
  fetchChainId,
  fetchLatestBlock,
  fetchLogs,
  fetchTimestamps,
} from "@/lib/rpc";
import { jsonSafe } from "@/lib/json";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

type Body = {
  network?: unknown;
  address?: unknown;
  abi?: unknown;
  range?: unknown;
  sample?: unknown;
};

function isNetwork(value: unknown): value is NetworkId {
  return value === "c-chain" || value === "fuji";
}

function json(data: unknown, status = 200) {
  return NextResponse.json(jsonSafe(data), { status });
}

export async function POST(request: Request) {
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return json({ error: "Request body must be JSON." }, 400);
  }

  if (!isNetwork(body.network)) {
    return json({ error: "Network must be c-chain or fuji." }, 400);
  }
  if (typeof body.address !== "string") {
    return json({ error: "Enter a contract address." }, 400);
  }

  let address: `0x${string}`;
  try {
    address = normalizeAddress(body.address);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Invalid address." }, 400);
  }

  const range = body.range === 300 ? 300 : 100;
  let abi = defaultErc20Abi;
  if (body.abi != null && body.abi !== "") {
    try {
      abi = typeof body.abi === "string" ? validateAbi(JSON.parse(body.abi)) : validateAbi(body.abi);
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Invalid ABI." }, 400);
    }
  }

  if (body.sample === true) {
    const sample = loadSamplePayload(body.network, address, "manual");
    if (!sample) {
      return json({ error: "No sample dataset is available for this selection." }, 404);
    }
    return json(sample);
  }

  try {
    const rpcOptions = { deadline: Date.now() + EVENTS_DEADLINE_MS };
    const [chainId, latest] = await Promise.all([
      fetchChainId(body.network, rpcOptions),
      fetchLatestBlock(body.network, rpcOptions),
    ]);
    if (chainId !== NETWORKS[body.network].chainId) {
      throw new Error("RPC chain ID did not match the selected network.");
    }
    const { fromBlock, toBlock } = latestRange(latest, range);
    const logs = await fetchLogs(body.network, address, fromBlock, toBlock, rpcOptions);
    const timestamps = await fetchTimestamps(
      body.network,
      logs.map((log) => log.blockNumber),
      rpcOptions,
    );
    const missingTimestamp = logs.some((log) => {
      const decimal = BigInt(log.blockNumber).toString();
      return timestamps[log.blockNumber] == null && timestamps[decimal] == null;
    });
    if (missingTimestamp) {
      throw new Error("The Avalanche RPC did not return a timestamp for every block.");
    }
    const preset = PRESETS.find(
      (item) => item.network === body.network && item.address.toLowerCase() === address.toLowerCase(),
    );
    const events = decodeLogs({
      logs,
      abi,
      timestamps,
      decimals: preset?.decimals ?? null,
      synthetic: false,
    });
    const payload: EventsPayload = {
      source: "live",
      banner: liveBanner(body.network),
      network: body.network,
      chainId,
      contractAddress: address,
      latestBlock: String(latest),
      fromBlock: String(fromBlock),
      toBlock: String(toBlock),
      events,
      recordedAt: null,
      synthetic: false,
      dataSource: NETWORKS[body.network].rpcUrl,
    };
    return json(payload);
  } catch {
    const sample = loadSamplePayload(body.network, address, "unavailable");
    if (sample) {
      return json(sample);
    }
    return json(
      {
        error:
          "The live Avalanche RPC is unavailable, and no sample dataset matches this contract.",
      },
      503,
    );
  }
}
