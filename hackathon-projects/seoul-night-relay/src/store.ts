/** Snapshot/object store. Production uses D1 so the relay can run on Workers Free without a payment method. */

export type StoredObject = {
  json(): Promise<unknown>;
  text(): Promise<string>;
};

export type ListedObject = {
  key: string;
  size: number;
  uploaded?: Date | string;
};

export type ListResult = {
  objects: ListedObject[];
  truncated: boolean;
  cursor?: string;
};

export interface SnapshotStore {
  get(key: string): Promise<StoredObject | null>;
  put(key: string, value: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<ListResult>;
}

export const OBJECTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS objects (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  uploaded TEXT NOT NULL
)
`.trim();

export async function ensureSchema(db: D1Database): Promise<void> {
  await db.prepare(OBJECTS_SCHEMA).run();
}

export function createD1Store(db: D1Database): SnapshotStore {
  return {
    async get(key: string) {
      const row = await db.prepare("SELECT body FROM objects WHERE key = ?").bind(key).first<{ body: string }>();
      if (!row) return null;
      return {
        json: async () => JSON.parse(row.body),
        text: async () => row.body,
      };
    },
    async put(key: string, value: string) {
      const uploaded = new Date().toISOString();
      await db
        .prepare(
          "INSERT INTO objects (key, body, uploaded) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, uploaded = excluded.uploaded",
        )
        .bind(key, value, uploaded)
        .run();
    },
    async list(options = {}) {
      const prefix = options.prefix ?? "";
      const limit = Math.min(options.limit ?? 1000, 1000);
      // key >= prefix AND key < prefix + \uFFFF is a prefix range in SQLite text order.
      const rows = await db
        .prepare("SELECT key, length(body) AS size, uploaded FROM objects WHERE key >= ? AND key < ? ORDER BY key LIMIT ?")
        .bind(prefix, `${prefix}\uffff`, limit + 1)
        .all<{ key: string; size: number; uploaded: string }>();
      const list = rows.results ?? [];
      const truncated = list.length > limit;
      const objects = (truncated ? list.slice(0, limit) : list).map((row) => ({
        key: row.key,
        size: Number(row.size) || 0,
        uploaded: row.uploaded,
      }));
      return { objects, truncated, cursor: truncated ? objects[objects.length - 1]?.key : undefined };
    },
  };
}

export class MemoryStore implements SnapshotStore {
  store = new Map<string, string>();

  async get(key: string) {
    const value = this.store.get(key);
    if (value === undefined) return null;
    return {
      json: async () => JSON.parse(value),
      text: async () => value,
    };
  }

  async put(key: string, value: string) {
    this.store.set(key, value);
  }

  async list(options: { prefix?: string; limit?: number } = {}) {
    const prefix = options.prefix ?? "";
    const keys = [...this.store.keys()].filter((key) => key.startsWith(prefix)).sort();
    const objects = keys.map((key) => ({ key, size: this.store.get(key)!.length }));
    return { objects, truncated: false };
  }
}

export function getStore(env: Env): SnapshotStore {
  if (env.STORE) return env.STORE;
  if (!env.DB) throw new Error("D1 binding DB is not configured");
  return createD1Store(env.DB);
}
