import { DEFAULT_PRESET, PRESETS, type NetworkId, type PresetId } from "./networks";

export const SETTINGS_KEY = "avax-indexer-demo-settings";

export type DemoSettings = {
  network: NetworkId;
  presetId: PresetId | "custom";
  customAddress: string;
  customAbi: string;
  range: 100 | 300;
  showSample: boolean;
};

export const DEFAULT_SETTINGS: DemoSettings = {
  network: "c-chain",
  presetId: DEFAULT_PRESET.id,
  customAddress: "",
  customAbi: "",
  range: 100,
  showSample: false,
};

function isNetwork(value: unknown): value is NetworkId {
  return value === "c-chain" || value === "fuji";
}

function isPreset(value: unknown): value is PresetId | "custom" {
  return value === "custom" || PRESETS.some((preset) => preset.id === value);
}

export function validateSettings(value: unknown): DemoSettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_SETTINGS };
  const raw = value as Record<string, unknown>;
  const network = isNetwork(raw.network) ? raw.network : DEFAULT_SETTINGS.network;
  const presetId = isPreset(raw.presetId) ? raw.presetId : DEFAULT_SETTINGS.presetId;
  const range = raw.range === 300 ? 300 : 100;
  return {
    network,
    presetId,
    customAddress: typeof raw.customAddress === "string" ? raw.customAddress : "",
    customAbi: typeof raw.customAbi === "string" ? raw.customAbi : "",
    range,
    showSample: raw.showSample === true,
  };
}

export function loadSettings(): DemoSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return validateSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: DemoSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(validateSettings(settings)));
  } catch {
    // Ignore quota or private-mode failures.
  }
}

export function clearSettings(): void {
  try {
    localStorage.removeItem(SETTINGS_KEY);
  } catch {
    // Ignore storage failures.
  }
}
