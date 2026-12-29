export function jsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(jsonSafe);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([key, nested]) => [key, jsonSafe(nested)],
    );
    return Object.fromEntries(entries);
  }
  return value;
}

export function stringifyJson(value: unknown, space = 2): string {
  return JSON.stringify(jsonSafe(value), null, space);
}
