import { kstUsageKey, parseBudget } from "./config.ts";
import { getStore, type SnapshotStore } from "./store.ts";

export type UsageRecord = {
  date: string;
  calls: number;
  proxy: number;
  collect: number;
  updated_at: string;
};

export async function readUsage(store: SnapshotStore, now = new Date()): Promise<UsageRecord> {
  const key = kstUsageKey(now);
  const date = key.slice("meta/usage/".length, -".json".length);
  const object = await store.get(key);
  if (!object) {
    return { date, calls: 0, proxy: 0, collect: 0, updated_at: now.toISOString() };
  }
  try {
    const parsed = (await object.json()) as Partial<UsageRecord>;
    return {
      date,
      calls: Number(parsed.calls) || 0,
      proxy: Number(parsed.proxy) || 0,
      collect: Number(parsed.collect) || 0,
      updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : now.toISOString(),
    };
  } catch {
    return { date, calls: 0, proxy: 0, collect: 0, updated_at: now.toISOString() };
  }
}

export async function addUsage(
  store: SnapshotStore,
  kind: "proxy" | "collect",
  amount: number,
  now = new Date(),
): Promise<UsageRecord> {
  const current = await readUsage(store, now);
  const next: UsageRecord = {
    date: current.date,
    calls: current.calls + amount,
    proxy: current.proxy + (kind === "proxy" ? amount : 0),
    collect: current.collect + (kind === "collect" ? amount : 0),
    updated_at: now.toISOString(),
  };
  await store.put(kstUsageKey(now), JSON.stringify(next));
  return next;
}

export function remainingBudget(env: Env, usage: UsageRecord): number {
  return Math.max(0, parseBudget(env.DAILY_CALL_BUDGET) - usage.calls);
}

export function storeFromEnv(env: Env): SnapshotStore {
  return getStore(env);
}
