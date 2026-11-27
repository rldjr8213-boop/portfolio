import { flattenPopulation, type SnapshotFile } from "./collect.ts";
import type { SnapshotStore } from "./store.ts";

export type ExportFormat = "jsonl" | "csv" | "json";

export function parseFormat(raw: string | null): ExportFormat | null {
  const value = (raw ?? "jsonl").toLowerCase();
  if (value === "jsonl" || value === "csv" || value === "json") return value;
  return null;
}

export type FlatRow = {
  snapshot_key: string;
  collected_at: string;
  collected_at_kst: string;
  service: string;
  area_requested: string;
  ok: boolean;
  status: number;
  ms: number;
  area_cd?: string;
  area_nm?: string;
  ppltn_time?: string;
  congest_lvl?: string;
  ppltn_min?: string;
  ppltn_max?: string;
  error?: string;
};

export function flattenSnapshot(key: string, snapshot: SnapshotFile): FlatRow[] {
  return snapshot.results.map((result) => {
    const pop = flattenPopulation(result.body);
    return {
      snapshot_key: key,
      collected_at: snapshot.collected_at,
      collected_at_kst: snapshot.collected_at_kst,
      service: snapshot.service,
      area_requested: result.area,
      ok: result.ok,
      status: result.status,
      ms: result.ms,
      area_cd: pop.area_cd,
      area_nm: pop.area_nm,
      ppltn_time: pop.ppltn_time,
      congest_lvl: pop.congest_lvl,
      ppltn_min: pop.ppltn_min,
      ppltn_max: pop.ppltn_max,
      error: result.error,
    };
  });
}

const CSV_COLUMNS: Array<keyof FlatRow> = [
  "snapshot_key",
  "collected_at",
  "collected_at_kst",
  "service",
  "area_requested",
  "ok",
  "status",
  "ms",
  "area_cd",
  "area_nm",
  "ppltn_time",
  "congest_lvl",
  "ppltn_min",
  "ppltn_max",
  "error",
];

export function toCsv(rows: FlatRow[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(CSV_COLUMNS.map((col) => csvCell(row[col])).join(","));
  }
  return lines.join("\n") + "\n";
}

export function toJsonl(rows: FlatRow[]): string {
  return rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : "");
}

function csvCell(value: unknown): string {
  if (value === undefined || value === null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function normalizeBound(value: string | null, edge: "start" | "end"): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return edge === "start" ? `${value}T00:00:00+09:00` : `${value}T23:59:59+09:00`;
  }
  return value;
}

export function inRange(key: string, from: string | null, to: string | null): boolean {
  // keys: snapshots/YYYY-MM-DD/HHMM.json
  const match = key.match(/^snapshots\/(\d{4}-\d{2}-\d{2})\/(\d{4})\.json$/);
  if (!match) return false;
  const stamp = `${match[1]}T${match[2].slice(0, 2)}:${match[2].slice(2)}:00+09:00`;
  const start = normalizeBound(from, "start");
  const end = normalizeBound(to, "end");
  if (start && stamp < start) return false;
  if (end && stamp > end) return false;
  return true;
}

export async function listSnapshotKeys(store: SnapshotStore, prefix = "snapshots/"): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.list({ prefix, cursor, limit: 1000 });
    for (const obj of page.objects) keys.push(obj.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  keys.sort();
  return keys;
}

export async function loadRows(
  store: SnapshotStore,
  from: string | null,
  to: string | null,
): Promise<FlatRow[]> {
  const keys = await listSnapshotKeys(store);
  const rows: FlatRow[] = [];
  for (const key of keys) {
    if (!inRange(key, from, to)) continue;
    const object = await store.get(key);
    if (!object) continue;
    try {
      const snapshot = (await object.json()) as SnapshotFile;
      rows.push(...flattenSnapshot(key, snapshot));
    } catch {
      // skip corrupt objects
    }
  }
  return rows;
}
