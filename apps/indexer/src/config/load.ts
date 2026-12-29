import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { ERC20_ABI } from "../erc20";

const addressSchema = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/, "address must be a 20-byte hex string");

const contractSchema = z.object({
  name: z.string().min(1),
  address: addressSchema,
  abi: z.union([z.literal("erc20"), z.array(z.record(z.unknown()))]),
});

const chainSchema = z.object({
  name: z.string().min(1),
  chainId: z.number().int().positive(),
  rpcUrl: z.string().url(),
  startBlock: z.number().int().nonnegative(),
  confirmations: z.number().int().nonnegative().optional(),
  contracts: z.array(contractSchema).min(1),
});

export const indexerConfigSchema = z.object({
  pollIntervalMs: z.number().int().positive().optional(),
  maxRange: z.number().int().positive().max(100).optional(),
  retainedBlocks: z.number().int().positive().optional(),
  chains: z.array(chainSchema).min(1),
});

export type ContractConfig = {
  name: string;
  address: string;
  abi: unknown[];
};

export type ChainConfig = {
  name: string;
  chainId: number;
  rpcUrl: string;
  startBlock: number;
  confirmations: number;
  contracts: ContractConfig[];
};

export type IndexerConfig = {
  pollIntervalMs: number;
  maxRange: number;
  retainedBlocks: number;
  chains: ChainConfig[];
};

function resolveAbi(abi: "erc20" | Record<string, unknown>[]): unknown[] {
  if (abi === "erc20") return ERC20_ABI as unknown as unknown[];
  return abi;
}

export function parseIndexerConfig(raw: unknown): IndexerConfig {
  const parsed = indexerConfigSchema.parse(raw);
  return {
    pollIntervalMs: parsed.pollIntervalMs ?? 4000,
    maxRange: parsed.maxRange ?? 50,
    retainedBlocks: parsed.retainedBlocks ?? 256,
    chains: parsed.chains.map((chain) => ({
      name: chain.name,
      chainId: chain.chainId,
      rpcUrl: chain.rpcUrl,
      startBlock: chain.startBlock,
      confirmations: chain.confirmations ?? 2,
      contracts: chain.contracts.map((contract) => ({
        name: contract.name,
        address: contract.address.toLowerCase(),
        abi: resolveAbi(contract.abi),
      })),
    })),
  };
}

function findRepoRoot(start: string): string | null {
  let dir = start;
  while (true) {
    const pkgPath = resolve(dir, "package.json");
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { workspaces?: unknown };
        if (pkg.workspaces) return dir;
      } catch {
        // Keep walking if package.json cannot be parsed.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function resolveIndexerConfigPath(
  configured: string | undefined,
  options: { cwd?: string; moduleDir?: string } = {},
): string {
  const cwd = options.cwd ?? process.cwd();
  const moduleDir = options.moduleDir ?? __dirname;
  const packageRoot = resolve(moduleDir, "../..");
  const repoRoot = findRepoRoot(packageRoot) ?? findRepoRoot(cwd);
  const explicit = Boolean(configured?.trim());
  const requested = configured?.trim() || "config/indexer.json";

  if (isAbsolute(requested)) {
    if (!existsSync(requested)) {
      throw new Error(`Indexer config not found: ${requested}`);
    }
    return requested;
  }

  const candidates = [
    resolve(cwd, requested),
    repoRoot ? resolve(repoRoot, requested) : null,
    resolve(packageRoot, requested),
    explicit ? null : resolve(packageRoot, "config/indexer.json"),
  ].filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  throw new Error(`Indexer config not found: ${requested}`);
}

export function loadIndexerConfig(env: NodeJS.ProcessEnv = process.env): IndexerConfig {
  if (env.INDEXER_CONFIG_JSON) {
    return parseIndexerConfig(JSON.parse(env.INDEXER_CONFIG_JSON));
  }
  const path = resolveIndexerConfigPath(env.INDEXER_CONFIG);
  const text = readFileSync(path, "utf8");
  return parseIndexerConfig(JSON.parse(text));
}

export function databaseUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DATABASE_URL?.trim()) return env.DATABASE_URL.trim();
  const password = env.POSTGRES_PASSWORD;
  if (!password) {
    throw new Error("POSTGRES_PASSWORD is missing");
  }
  const user = env.POSTGRES_USER ?? "indexer";
  const host = env.POSTGRES_HOST ?? "127.0.0.1";
  const port = env.POSTGRES_PORT ?? "5433";
  const database = env.POSTGRES_DB ?? "indexer";
  return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`;
}
