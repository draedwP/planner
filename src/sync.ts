import type { Entry } from "./plan.ts";
import { dayKey } from "./calendar.ts";

export function checked(value: unknown): Entry[] {
  if (!Array.isArray(value)) throw Error("Invalid task list");
  const ids = new Set<string>();
  for (const t of value) {
    if (!t || typeof t.id !== "string" || !t.id.trim() || t.id.startsWith("import:") ||
        ids.has(t.id) || typeof t.title !== "string" || !t.title.trim() ||
        typeof t.done !== "boolean" || typeof t.event !== "boolean" ||
        (t.event && !t.plannedAt) || (t.nextStep !== null && typeof t.nextStep !== "string") ||
        !Number.isSafeInteger(t.revision) || t.revision < 1 ||
        !Number.isSafeInteger(t.moves) || t.moves < 0) throw Error("Invalid task");
    ids.add(t.id);
    for (const time of [t.plannedAt, t.dueAt]) {
      if (time === null) continue;
      if (typeof time !== "string") throw Error("Invalid time");
      dayKey(time);
    }
  }
  return value;
}

function pause(message: string): never {
  const error = Error(message);
  error.name = "SyncPaused";
  throw error;
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Never infer deletion from a missing row. Keep both versions on divergent edits.
export function reconcile(base: Entry[], local: Entry[], remote: Entry[]) {
  const prior = new Map(checked(base).map(t => [t.id, t]));
  const result = new Map(checked(remote).map(t => [t.id, t]));
  for (const id of prior.keys()) {
    if (!result.has(id)) pause("Server history changed. Sync paused.");
  }
  for (const row of checked(local)) {
    const other = result.get(row.id);
    if (!other || equal(other, prior.get(row.id))) result.set(row.id, row);
    else if (!equal(row, other) && !equal(row, prior.get(row.id))) {
      const id = crypto.randomUUID();
      result.set(id, { ...row, title: ("Conflict · " + row.title).slice(0,180),
        revision: 1, id });
    }
  }
  return [...result.values()];
}

export async function exchange(token: string, base: Entry[], local: Entry[]) {
  async function request(body?: string) {
    const response = await fetch("/api/tasks", {
      method: body ? "PUT" : "GET", body, redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(6000),
    });
    if (response.status === 409) throw Error("Another device saved changes. Retry sync.");
    if (!response.ok) pause("Sync unavailable. Check the server and access key.");
    const { version, rows } = await response.json();
    if (!Number.isSafeInteger(version)) throw Error("Invalid sync response");
    return { version, rows: checked(rows) };
  }
  const server = await request();
  const rows = reconcile(base, local, server.rows);
  if (!equal(rows, server.rows)) {
    const saved = await request(JSON.stringify({version: server.version, rows}));
    if (!equal(saved.rows, rows) || saved.version !== server.version + 1)
      throw Error("Could not verify sync");
  }
  return rows;
}
