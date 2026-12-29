import sample from "../public/sample-events.json";
import { decodeLogs, defaultErc20Abi, type DecodedEvent, type RawLog } from "./decode";
import { NETWORKS, PRESETS, SAMPLE_BANNER, type NetworkId } from "./networks";

export type SampleFile = {
  recordedAt: string;
  source: string;
  note: string;
  synthetic: boolean;
  datasets: Record<
    string,
    {
      network: NetworkId;
      chainId: number;
      address: string;
      symbol: string;
      decimals: number;
      latestBlock: number;
      fromBlock: number;
      toBlock: number;
      logs: RawLog[];
      timestamps: Record<string, number>;
    }
  >;
};

export const SAMPLE_FILE = sample as SampleFile;

export type EventsPayload = {
  source: "live" | "sample";
  banner: string;
  network: NetworkId;
  chainId: number;
  contractAddress: string;
  latestBlock: string;
  fromBlock: string;
  toBlock: string;
  events: DecodedEvent[];
  recordedAt: string | null;
  synthetic: boolean;
  dataSource: string;
};

const DATASET_BY_PRESET: Record<string, string> = {
  "c-usdc": "c-chain-usdc",
  "c-wavax": "c-chain-wavax",
  "fuji-usdc": "fuji-usdc",
};

export function datasetKey(network: NetworkId, address: string): string | null {
  const preset = PRESETS.find(
    (item) =>
      item.network === network &&
      item.address.toLowerCase() === address.toLowerCase(),
  );
  return preset ? DATASET_BY_PRESET[preset.id] ?? null : null;
}

export function loadSamplePayload(
  network: NetworkId,
  address: string,
  reason: "unavailable" | "manual",
): EventsPayload | null {
  const key = datasetKey(network, address) ?? (network === "fuji" ? "fuji-usdc" : "c-usdc");
  const dataset = SAMPLE_FILE.datasets[key];
  if (!dataset) return null;
  const events = decodeLogs({
    logs: dataset.logs,
    abi: defaultErc20Abi,
    timestamps: dataset.timestamps,
    decimals: dataset.decimals,
    synthetic: SAMPLE_FILE.synthetic,
  });
  const banner =
    reason === "unavailable"
      ? SAMPLE_BANNER
      : SAMPLE_FILE.synthetic
        ? `Showing synthetic sample data recorded for the demo (${SAMPLE_FILE.recordedAt}).`
        : `Showing recorded sample data from ${SAMPLE_FILE.recordedAt}.`;
  return {
    source: "sample",
    banner,
    network: dataset.network,
    chainId: dataset.chainId,
    contractAddress: dataset.address,
    latestBlock: String(dataset.latestBlock),
    fromBlock: String(dataset.fromBlock),
    toBlock: String(dataset.toBlock),
    events,
    recordedAt: SAMPLE_FILE.recordedAt,
    synthetic: SAMPLE_FILE.synthetic,
    dataSource:
      reason === "unavailable"
        ? "Bundled sample (live RPC unavailable)"
        : "Bundled sample",
  };
}

export function liveBanner(network: NetworkId): string {
  return NETWORKS[network].liveBanner;
}

export function shouldUseSampleFallback(liveFailed: boolean, liveEventCount: number): boolean {
  return liveFailed && liveEventCount === 0;
}
