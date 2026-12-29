import type { DecodedEvent } from "./decode";
import { stringifyJson } from "./json";

export function eventsToJson(events: DecodedEvent[]): string {
  return stringifyJson(events);
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function eventsToCsv(events: DecodedEvent[]): string {
  const header = [
    "blockNumber",
    "timestamp",
    "eventName",
    "from",
    "to",
    "amount",
    "transactionHash",
    "contractAddress",
    "logIndex",
  ];
  const rows = events.map((event) =>
    [
      event.blockNumber,
      event.timestamp ? new Date(event.timestamp * 1000).toISOString() : "",
      event.eventName,
      event.from ?? "",
      event.to ?? "",
      event.amount ?? "",
      event.transactionHash,
      event.contractAddress,
      String(event.logIndex),
    ]
      .map(csvEscape)
      .join(","),
  );
  return [header.join(","), ...rows].join("\n");
}

export function downloadText(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
