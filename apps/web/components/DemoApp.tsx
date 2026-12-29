"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DecodedEvent } from "@/lib/decode";
import { parseAbiJson } from "@/lib/decode";
import { downloadText, eventsToCsv, eventsToJson } from "@/lib/export";
import type { EventsPayload } from "@/lib/fallback";
import { stringifyJson } from "@/lib/json";
import {
  DEFAULT_PRESET,
  NETWORKS,
  PRESETS,
  type NetworkId,
  type PresetId,
} from "@/lib/networks";
import {
  DEFAULT_SETTINGS,
  clearSettings,
  loadSettings,
  saveSettings,
  type DemoSettings,
} from "@/lib/storage";

const PAGE_SIZE = 10;

type HistoryItem = {
  id: string;
  message: string;
};

function shortHash(value: string): string {
  if (value.length < 14) return value;
  return `${value.slice(0, 8)}…${value.slice(-6)}`;
}

function formatTime(timestamp: number | null): string {
  if (!timestamp) return "Time unavailable";
  return new Date(timestamp * 1000).toLocaleString();
}

function webhookPayload(event: DecodedEvent, payload: EventsPayload) {
  return {
    id: `demo_${event.id}`,
    type: "event.indexed",
    simulated: true,
    note: "Demo preview only. This payload is not sent.",
    chainId: payload.chainId,
    network: payload.network,
    contractAddress: event.contractAddress,
    eventName: event.eventName,
    blockNumber: event.blockNumber,
    transactionHash: event.transactionHash,
    logIndex: event.logIndex,
    args: event.args,
    createdAt: new Date().toISOString(),
  };
}

export function DemoApp() {
  const [settings, setSettings] = useState<DemoSettings>(DEFAULT_SETTINGS);
  const [hydrated, setHydrated] = useState(false);
  const [payload, setPayload] = useState<EventsPayload | null>(null);
  const [events, setEvents] = useState<DecodedEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [eventFilter, setEventFilter] = useState("all");
  const [addressFilter, setAddressFilter] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    const saved = loadSettings();
    setSettings(saved);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    saveSettings(settings);
  }, [hydrated, settings]);

  const selectedPreset = PRESETS.find((preset) => preset.id === settings.presetId);
  const activeAddress =
    settings.presetId === "custom"
      ? settings.customAddress
      : (selectedPreset?.address ?? DEFAULT_PRESET.address);

  async function loadEvents(next = settings) {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    setFormError(null);
    setHistory([]);
    setVisibleCount(PAGE_SIZE);

    const preset = PRESETS.find((item) => item.id === next.presetId);
    const address = next.presetId === "custom" ? next.customAddress.trim() : preset?.address;
    if (!address) {
      if (id !== requestId.current) return;
      setFormError("Enter a contract address.");
      setLoading(false);
      return;
    }

    let abi: unknown = undefined;
    if (next.presetId === "custom" && next.customAbi.trim()) {
      try {
        abi = parseAbiJson(next.customAbi);
      } catch (err) {
        if (id !== requestId.current) return;
        setFormError(err instanceof Error ? err.message : "Invalid ABI.");
        setLoading(false);
        return;
      }
    }

    try {
      const response = await fetch("/api/events", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network: next.network,
          address,
          abi,
          range: next.range,
          sample: next.showSample,
        }),
      });
      const data = (await response.json()) as EventsPayload & { error?: string };
      if (id !== requestId.current) return;
      if (!response.ok) {
        throw new Error(data.error || "The demo could not load events.");
      }
      setPayload(data);
      setEvents(data.events);
      setSelectedId(data.events[0]?.id ?? null);
    } catch (err) {
      if (id !== requestId.current) return;
      setPayload(null);
      setEvents([]);
      setError(err instanceof Error ? err.message : "The demo could not load events.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (!hydrated) return;
    void loadEvents(settings);
    // Load when persisted settings first become available.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  const eventNames = useMemo(() => {
    return [...new Set(events.map((event) => event.eventName))].sort();
  }, [events]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const addressQuery = addressFilter.trim().toLowerCase();
    return events.filter((event) => {
      if (eventFilter !== "all" && event.eventName !== eventFilter) return false;
      if (addressQuery) {
        const haystack = [event.from, event.to, event.contractAddress, ...event.args.map((arg) => arg.value)]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(addressQuery)) return false;
      }
      if (!query) return true;
      const blob = [
        event.eventName,
        event.transactionHash,
        event.blockNumber,
        event.from,
        event.to,
        event.amount,
        ...event.args.map((arg) => `${arg.name} ${arg.value}`),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return blob.includes(query);
    });
  }, [events, search, eventFilter, addressFilter]);

  const visible = filtered.slice(0, visibleCount);
  const selected = events.find((event) => event.id === selectedId) ?? visible[0] ?? null;
  const network = NETWORKS[settings.network];

  function updateSettings(patch: Partial<DemoSettings>) {
    setSettings((current) => ({ ...current, ...patch }));
  }

  function applyPreset(id: PresetId) {
    const preset = PRESETS.find((item) => item.id === id);
    if (!preset) return;
    const next = {
      ...settings,
      presetId: id,
      network: preset.network,
      customAddress: "",
      customAbi: "",
    };
    setSettings(next);
    void loadEvents(next);
  }

  function resetAll() {
    clearSettings();
    setSettings({ ...DEFAULT_SETTINGS });
    setSearch("");
    setEventFilter("all");
    setAddressFilter("");
    setHistory([]);
    void loadEvents({ ...DEFAULT_SETTINGS });
  }

  function simulateChangedBlock() {
    if (visible.length === 0) return;
    const target = visible[0];
    setEvents((current) => current.filter((event) => event.id !== target.id));
    setHistory((current) => [
      {
        id: `${Date.now()}`,
        message: `Local simulation only: removed ${target.eventName} from block ${target.blockNumber} (${shortHash(target.transactionHash)}). The real Avalanche chain was not changed.`,
      },
      ...current,
    ]);
    if (selectedId === target.id) {
      setSelectedId(null);
    }
  }

  function resetSimulation() {
    if (!payload) return;
    setEvents(payload.events);
    setHistory([]);
    setSelectedId(payload.events[0]?.id ?? null);
  }

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 md:gap-6">
      <section className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4 sm:p-5">
        <p className="max-w-full text-sm leading-6 text-[#c9d4e5] whitespace-pre-wrap [overflow-wrap:anywhere]">
          This page reads recent logs from two fixed public Avalanche RPCs. It needs no database,
          wallet, API keys, or environment variables. The production indexer is a separate
          self-hosted service.
        </p>
      </section>

      <section className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4 sm:p-5">
        <h2 className="mb-4 text-lg font-semibold">Query</h2>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
          <label className="grid min-w-0 gap-2 text-sm">
            <span>Network</span>
            <select
              className="min-h-11 w-full min-w-0 rounded-lg border border-[#2b3b57] bg-[#182338] px-3 text-[#f4f7fb]"
              value={settings.network}
              onChange={(event) => {
                const nextNetwork = event.target.value as NetworkId;
                const matching = PRESETS.find((preset) => preset.network === nextNetwork);
                const next: DemoSettings = {
                  ...settings,
                  network: nextNetwork,
                  presetId: matching?.id ?? "custom",
                };
                setSettings(next);
                void loadEvents(next);
              }}
            >
              <option value="c-chain">Avalanche C-Chain (43114)</option>
              <option value="fuji">Avalanche Fuji (43113)</option>
            </select>
          </label>

          <label className="grid min-w-0 gap-2 text-sm">
            <span>Block range</span>
            <select
              className="min-h-11 w-full min-w-0 rounded-lg border border-[#2b3b57] bg-[#182338] px-3 text-[#f4f7fb]"
              value={settings.range}
              onChange={(event) => {
                const next: DemoSettings = {
                  ...settings,
                  range: event.target.value === "300" ? 300 : 100,
                };
                setSettings(next);
                void loadEvents(next);
              }}
            >
              <option value={100}>Latest 100 blocks</option>
              <option value={300}>Latest 300 blocks</option>
            </select>
          </label>
        </div>

        <div className="mt-4 flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
          {PRESETS.filter((preset) => preset.network === settings.network).map((preset) => (
            <button
              key={preset.id}
              className={`min-h-11 whitespace-nowrap rounded-lg px-4 text-sm font-medium ${
                settings.presetId === preset.id
                  ? "bg-[#c62828] text-white"
                  : "border border-[#2b3b57] bg-[#182338] text-[#f4f7fb]"
              }`}
              type="button"
              onClick={() => applyPreset(preset.id)}
            >
              {preset.label}
            </button>
          ))}
          <button
            className={`min-h-11 whitespace-nowrap rounded-lg px-4 text-sm font-medium ${
              settings.presetId === "custom"
                ? "bg-[#c62828] text-white"
                : "border border-[#2b3b57] bg-[#182338] text-[#f4f7fb]"
            }`}
            type="button"
            onClick={() => updateSettings({ presetId: "custom" })}
          >
            Custom contract
          </button>
        </div>

        {settings.presetId === "custom" ? (
          <div className="mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
            <label className="grid min-w-0 gap-2 text-sm">
              <span>Contract address</span>
              <input
                className="min-h-11 w-full min-w-0 rounded-lg border border-[#2b3b57] bg-[#182338] px-3 text-[#f4f7fb]"
                value={settings.customAddress}
                onChange={(event) => updateSettings({ customAddress: event.target.value })}
                placeholder="0x…"
                autoComplete="off"
              />
            </label>
            <label className="grid min-w-0 gap-2 text-sm">
              <span>JSON ABI</span>
              <textarea
                className="min-h-36 w-full min-w-0 max-w-full rounded-lg border border-[#2b3b57] bg-[#182338] px-3 py-2 text-[#f4f7fb] whitespace-pre-wrap [overflow-wrap:anywhere]"
                value={settings.customAbi}
                onChange={(event) => updateSettings({ customAbi: event.target.value })}
                placeholder='[{"type":"event","name":"Transfer",...}]'
              />
            </label>
          </div>
        ) : (
          <p className="mt-4 max-w-full text-sm text-[#c9d4e5] whitespace-pre-wrap [overflow-wrap:anywhere]">
            Watching {selectedPreset?.label} at {activeAddress}
            {selectedPreset ? ` (${selectedPreset.decimals} decimals).` : "."}
          </p>
        )}

        {formError ? (
          <p className="mt-3 text-sm text-[#fecaca]" role="alert">
            {formError}
          </p>
        ) : null}

        <div className="mt-4 flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button
            className="min-h-11 whitespace-nowrap rounded-lg bg-[#c62828] px-4 text-sm font-medium text-white"
            type="button"
            onClick={() => void loadEvents(settings)}
          >
            Refresh
          </button>
          <button
            className="min-h-11 whitespace-nowrap rounded-lg border border-[#2b3b57] bg-[#182338] px-4 text-sm font-medium"
            type="button"
            onClick={resetAll}
          >
            Reset filters and settings
          </button>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              checked={settings.showSample}
              type="checkbox"
              onChange={(event) => {
                const next = { ...settings, showSample: event.target.checked };
                setSettings(next);
                void loadEvents(next);
              }}
            />
            View sample data
          </label>
        </div>
      </section>

      {payload && !loading ? (
        <div
          className={`min-w-0 rounded-2xl border p-4 text-sm sm:p-5 ${
            payload.source === "live"
              ? "border-[#166534] bg-[#052e16] text-[#dcfce7]"
              : "border-[#854d0e] bg-[#422006] text-[#fef3c7]"
          }`}
          role="status"
        >
          {payload.banner}
        </div>
      ) : null}

      {loading ? (
        <section className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4 sm:p-5">
          <p>Loading events…</p>
        </section>
      ) : null}

      {error ? (
        <section className="min-w-0 rounded-2xl border border-[#7f1d1d] bg-[#3f1212] p-4 sm:p-5" role="alert">
          <p className="max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]">{error}</p>
        </section>
      ) : null}

      {payload && !loading ? (
        <>
          <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Latest block", payload.latestBlock],
              ["Scanned range", `${payload.fromBlock} – ${payload.toBlock}`],
              ["Events", String(filtered.length)],
              ["Data source", payload.dataSource],
            ].map(([label, value]) => (
              <article
                key={label}
                className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4"
              >
                <p className="text-sm text-[#c9d4e5]">{label}</p>
                <p className="mt-2 max-w-full text-lg font-semibold whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {value}
                </p>
              </article>
            ))}
          </section>

          <section className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4 sm:p-5">
            <h2 className="mb-4 text-lg font-semibold">Filters</h2>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-3">
              <label className="grid min-w-0 gap-2 text-sm">
                <span>Search</span>
                <input
                  className="min-h-11 w-full min-w-0 rounded-lg border border-[#2b3b57] bg-[#182338] px-3"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setVisibleCount(PAGE_SIZE);
                  }}
                />
              </label>
              <label className="grid min-w-0 gap-2 text-sm">
                <span>Event</span>
                <select
                  className="min-h-11 w-full min-w-0 rounded-lg border border-[#2b3b57] bg-[#182338] px-3"
                  value={eventFilter}
                  onChange={(event) => {
                    setEventFilter(event.target.value);
                    setVisibleCount(PAGE_SIZE);
                  }}
                >
                  <option value="all">All events</option>
                  {eventNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 gap-2 text-sm">
                <span>Address</span>
                <input
                  className="min-h-11 w-full min-w-0 rounded-lg border border-[#2b3b57] bg-[#182338] px-3"
                  value={addressFilter}
                  onChange={(event) => {
                    setAddressFilter(event.target.value);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  placeholder="from, to, or contract"
                />
              </label>
            </div>
            <div className="mt-4 flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
              <button
                className="min-h-11 whitespace-nowrap rounded-lg border border-[#2b3b57] bg-[#182338] px-4 text-sm"
                type="button"
                onClick={() => downloadText("avax-events.json", eventsToJson(filtered), "application/json")}
              >
                Export JSON
              </button>
              <button
                className="min-h-11 whitespace-nowrap rounded-lg border border-[#2b3b57] bg-[#182338] px-4 text-sm"
                type="button"
                onClick={() => downloadText("avax-events.csv", eventsToCsv(filtered), "text/csv")}
              >
                Export CSV
              </button>
            </div>
          </section>

          <section className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4 sm:p-5">
            <div className="mb-4 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-lg font-semibold">Events</h2>
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                <button
                  className="min-h-11 whitespace-nowrap rounded-lg border border-[#2b3b57] bg-[#182338] px-4 text-sm"
                  type="button"
                  onClick={simulateChangedBlock}
                >
                  Simulate a changed block
                </button>
                <button
                  className="min-h-11 whitespace-nowrap rounded-lg border border-[#2b3b57] bg-[#182338] px-4 text-sm"
                  type="button"
                  onClick={resetSimulation}
                >
                  Reset simulation
                </button>
              </div>
            </div>
            <p className="mb-4 text-sm text-[#c9d4e5]">
              Simulate a changed block edits only this browser copy. It never changes the real chain.
            </p>

            {filtered.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#2b3b57] p-4 text-sm text-[#c9d4e5]">
                {events.length > 0
                  ? "No matching events."
                  : "No events in this range. Live empty results stay empty and are not replaced with samples."}
              </p>
            ) : (
              <>
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 md:hidden">
                  {visible.map((event) => (
                    <article
                      key={event.id}
                      className="min-w-0 rounded-xl border border-[#2b3b57] bg-[#182338] p-4"
                    >
                      <EventCard
                        event={event}
                        explorer={network.explorerTx(event.transactionHash)}
                        selected={selected?.id === event.id}
                        onSelect={() => setSelectedId(event.id)}
                      />
                    </article>
                  ))}
                </div>

                <div className="hidden min-w-0 md:block">
                  <div className="max-w-full overflow-x-auto rounded-xl border border-[#2b3b57]">
                    <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                      <thead className="bg-[#182338] text-[#c9d4e5]">
                        <tr>
                          <th className="px-3 py-3 font-medium">Block</th>
                          <th className="px-3 py-3 font-medium">Time</th>
                          <th className="px-3 py-3 font-medium">Event</th>
                          <th className="px-3 py-3 font-medium">From / to</th>
                          <th className="px-3 py-3 font-medium">Amount</th>
                          <th className="px-3 py-3 font-medium">Transaction</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((event) => (
                          <tr
                            key={event.id}
                            className="cursor-pointer border-t border-[#2b3b57]"
                            onClick={() => setSelectedId(event.id)}
                          >
                            <td className="px-3 py-3 align-top">{event.blockNumber}</td>
                            <td className="px-3 py-3 align-top">{formatTime(event.timestamp)}</td>
                            <td className="px-3 py-3 align-top">
                              {event.eventName}
                              {event.synthetic ? " (synthetic)" : ""}
                            </td>
                            <td className="max-w-[220px] px-3 py-3 align-top whitespace-pre-wrap [overflow-wrap:anywhere]">
                              {event.from || event.to
                                ? `${event.from ?? "—"} → ${event.to ?? "—"}`
                                : event.args.map((arg) => `${arg.name}: ${arg.value}`).join(", ")}
                            </td>
                            <td className="px-3 py-3 align-top whitespace-pre-wrap [overflow-wrap:anywhere]">
                              {event.amountFormatted ?? event.amount ?? "—"}
                            </td>
                            <td className="px-3 py-3 align-top">
                              <a
                                href={network.explorerTx(event.transactionHash)}
                                rel="noreferrer"
                                target="_blank"
                              >
                                {shortHash(event.transactionHash)}
                              </a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {visibleCount < filtered.length ? (
                  <button
                    className="mt-4 min-h-11 w-full whitespace-nowrap rounded-lg border border-[#2b3b57] bg-[#182338] px-4 text-sm sm:w-auto"
                    type="button"
                    onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                  >
                    Load more
                  </button>
                ) : null}
              </>
            )}
          </section>

          <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
            <article className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4 sm:p-5">
              <h2 className="mb-3 text-lg font-semibold">Simulation history</h2>
              {history.length === 0 ? (
                <p className="text-sm text-[#c9d4e5]">No local corrections yet.</p>
              ) : (
                <ul className="grid min-w-0 gap-2">
                  {history.map((item) => (
                    <li
                      key={item.id}
                      className="max-w-full rounded-lg bg-[#182338] p-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
                    >
                      {item.message}
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4 sm:p-5">
              <h2 className="mb-3 text-lg font-semibold">Simulated webhook preview</h2>
              <p className="mb-3 text-sm text-[#c9d4e5]">
                This JSON is a preview only. The demo does not send webhooks.
              </p>
              {selected && payload ? (
                <pre className="max-h-80 max-w-full overflow-auto rounded-lg bg-[#182338] p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {stringifyJson(webhookPayload(selected, payload))}
                </pre>
              ) : (
                <p className="text-sm text-[#c9d4e5]">Select an event to preview a payload.</p>
              )}
            </article>
          </section>
        </>
      ) : null}

      <section className="min-w-0 rounded-2xl border border-[#2b3b57] bg-[#121a2b] p-4 sm:p-5">
        <h2 className="mb-3 text-lg font-semibold">Avalanche L1s</h2>
        <p className="mb-3 max-w-full text-sm leading-6 text-[#c9d4e5] whitespace-pre-wrap [overflow-wrap:anywhere]">
          The real indexer can follow an Avalanche L1, formerly called a subnet, by RPC URL. The
          same chain ID check, ABI decoding, and PostgreSQL storage apply. This Vercel demo stays
          limited to the two public C-Chain RPCs.
        </p>
        <pre className="max-w-full overflow-auto rounded-lg bg-[#182338] p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
{`{
  "name": "my-avalanche-l1",
  "chainId": 12345,
  "rpcUrl": "https://rpc.example-l1.network",
  "startBlock": 0,
  "contracts": [
    {
      "name": "Token",
      "address": "0x0000000000000000000000000000000000000001",
      "abi": "erc20"
    }
  ]
}`}
        </pre>
      </section>
    </div>
  );
}

function EventCard({
  event,
  explorer,
  selected,
  onSelect,
}: {
  event: DecodedEvent;
  explorer: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button className="grid w-full min-w-0 gap-2 text-left" type="button" onClick={onSelect}>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <p className="font-medium">
          {event.eventName}
          {event.synthetic ? " (synthetic)" : ""}
        </p>
        {selected ? <span className="text-xs text-[#fcd34d]">Selected</span> : null}
      </div>
      <p className="text-sm text-[#c9d4e5]">Block {event.blockNumber}</p>
      <p className="text-sm text-[#c9d4e5]">{formatTime(event.timestamp)}</p>
      <p className="max-w-full text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
        {event.from || event.to
          ? `${event.from ?? "—"} → ${event.to ?? "—"}`
          : event.args.map((arg) => `${arg.name}: ${arg.value}`).join(", ")}
      </p>
      <p className="max-w-full text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
        Amount: {event.amountFormatted ?? event.amount ?? "—"}
      </p>
      <a
        className="max-w-full text-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
        href={explorer}
        rel="noreferrer"
        target="_blank"
        onClick={(click) => click.stopPropagation()}
      >
        {event.transactionHash}
      </a>
    </button>
  );
}
