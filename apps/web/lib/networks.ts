export type NetworkId = "c-chain" | "fuji";

export type NetworkConfig = {
  id: NetworkId;
  name: string;
  chainId: number;
  rpcUrl: string;
  explorerTx: (hash: string) => string;
  explorerAddress: (address: string) => string;
  liveBanner: string;
};

export const NETWORKS: Record<NetworkId, NetworkConfig> = {
  "c-chain": {
    id: "c-chain",
    name: "Avalanche C-Chain",
    chainId: 43114,
    rpcUrl: "https://api.avax.network/ext/bc/C/rpc",
    explorerTx: (hash) => `https://snowtrace.io/tx/${hash}`,
    explorerAddress: (address) => `https://snowtrace.io/address/${address}`,
    liveBanner: "Live data from Avalanche C-Chain.",
  },
  fuji: {
    id: "fuji",
    name: "Avalanche Fuji",
    chainId: 43113,
    rpcUrl: "https://api.avax-test.network/ext/bc/C/rpc",
    explorerTx: (hash) => `https://testnet.snowtrace.io/tx/${hash}`,
    explorerAddress: (address) => `https://testnet.snowtrace.io/address/${address}`,
    liveBanner: "Live data from Avalanche Fuji.",
  },
};

export type PresetId = "c-usdc" | "c-wavax" | "fuji-usdc";

export type TokenPreset = {
  id: PresetId;
  network: NetworkId;
  label: string;
  symbol: string;
  address: `0x${string}`;
  decimals: number;
};

export const PRESETS: TokenPreset[] = [
  {
    id: "c-usdc",
    network: "c-chain",
    label: "C-Chain USDC",
    symbol: "USDC",
    address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
    decimals: 6,
  },
  {
    id: "c-wavax",
    network: "c-chain",
    label: "C-Chain WAVAX",
    symbol: "WAVAX",
    address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
    decimals: 18,
  },
  {
    id: "fuji-usdc",
    network: "fuji",
    label: "Fuji USDC",
    symbol: "USDC",
    address: "0x5425890298aed601595a70AB815c96711a31Bc65",
    decimals: 6,
  },
];

export const DEFAULT_PRESET = PRESETS[0];

export const ERC20_ABI = [
  {
    type: "event",
    name: "Transfer",
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Approval",
    inputs: [
      { name: "owner", type: "address", indexed: true },
      { name: "spender", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
    ],
  },
] as const;

export const MAX_BLOCK_RANGE = 100;
export const SAMPLE_BANNER =
  "Showing sample data because the live Avalanche RPC is unavailable.";
