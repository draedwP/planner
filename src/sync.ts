import { validateDetails, validateRemoval, type Entry } from "./plan.ts";
import { dayKey } from "./calendar.ts";
import { timeoutSignal } from "./timeout.ts";

export type SharedTimes = { morning:string; evening:string; revision:number };

export function checkedTimes(value:unknown):SharedTimes {
  const {morning, evening, revision} = (value ?? {}) as SharedTimes;
  const valid = (t:string)=>typeof t==="string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
  if (!valid(morning) || !valid(evening) || morning>=evening ||
      !Number.isSafeInteger(revision) || revision<0 || revision>=Number.MAX_SAFE_INTEGER)
    throw Error("Invalid shared check-in times");
  return {morning,evening,revision};
}

export async function publishTimes(token:string, times:SharedTimes) {
  const response = await fetch("/api/schedule",{
    method:"PUT", redirect:"error", cache:"no-store", signal:timeoutSignal(6000),
    headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify(checkedTimes(times)),
  });
  if (response.status===409) throw Error("Another device changed the times. Sync and compare before sharing again.");
  if (!response.ok) throw Error("Check the server and access key, then sync to verify the times.");
  const saved = checkedTimes(await response.json());
  if (saved.morning!==times.morning || saved.evening!==times.evening || saved.revision!==times.revision+1)
    throw Error("Could not verify the shared times. Sync to check.");
  return saved;
}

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
    validateDetails(t);
    validateRemoval(t);
    ids.add(t.id);
    for (const time of [t.plannedAt, t.dueAt]) {
      if (time === null) continue;
      if (typeof time !== "string") throw Error("Invalid time");
      dayKey(time);
    }
  }
  return value;
}

function retry(message: string): never {
  const error = Error(message);
  error.name = "SyncRetry";
  throw error;
}

function pause(message: string): never {
  const error = Error(message);
  error.name = "SyncPaused";
  throw error;
}

// Only an explicit merge can resolve this, so callers can offer one.
function rewritten(): never {
  const error = Error("The server is missing tasks or has older versions. Nothing was changed.");
  error.name = "SyncHistory";
  throw error;
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// The same conflict always gets the same ID, so retrying a sync cannot copy it twice.
function conflictId(row: Entry) {
  const text = JSON.stringify(row);
  const hashes = [2166136261, 16777619].map(seed => {
    for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619);
    return (seed >>> 0).toString(36);
  });
  return [row.id, "conflict", row.revision, ...hashes].join(":");
}

function copied(row: Entry): Entry {
  return { ...row, title: ("Conflict · " + row.title).slice(0,180), revision: 1, id: conflictId(row) };
}

// A revision never goes back or changes content. If it did, the server was replaced or restored.
function checkHistory(base: Entry[], remote: Entry[]) {
  const current = new Map(remote.map(row => [row.id, row]));
  for (const row of checked(base)) {
    const other = current.get(row.id);
    if (!other || other.revision < row.revision ||
        (other.revision === row.revision && !equal(other, row))) rewritten();
  }
}

// Join a replaced or restored server on request. The latest revision keeps the task.
// The other version becomes a copy, because either side may hold edits the other never saw.
export function rejoin(base: Entry[], local: Entry[], remote: Entry[]) {
  const prior = new Map(checked(base).map(t => [t.id, t]));
  const result = new Map(checked(remote).map(t => [t.id, t]));
  for (const row of checked(local)) {
    const other = result.get(row.id);
    if (!other) result.set(row.id, row);
    if (!other || equal(row, other)) continue;
    const newer = row.revision > other.revision;
    if (newer) result.set(row.id, row);
    else if (other.revision > row.revision && equal(row, prior.get(row.id))) continue;
    const lost = newer ? other : row;
    if (lost.deleted) continue; // A deletion holds nothing to review.
    const copy = copied(lost);
    if (!result.has(copy.id)) result.set(copy.id, copy);
  }
  return [...result.values()];
}

// Never infer deletion from a missing row. Keep both versions on divergent edits.
// sent holds rows this device uploaded without seeing a response. Finding one of them on the
// server means this device's upload arrived, not that another device made an edit.
export function reconcile(base: Entry[], local: Entry[], remote: Entry[], sent: Entry[] = []) {
  const prior = new Map(checked(base).map(t => [t.id, t]));
  const result = new Map(checked(remote).map(t => [t.id, t]));
  for (const id of prior.keys()) {
    if (!result.has(id)) pause("Server history changed. Sync paused.");
  }
  const own = new Set(sent.map(row => JSON.stringify(row)));
  for (const row of checked(local)) {
    const other = result.get(row.id);
    if (!other || equal(other, prior.get(row.id)) || own.has(JSON.stringify(other))) result.set(row.id, row);
    else if (!row.deleted && !equal(row, other) && !equal(row, prior.get(row.id))) {
      const copy = copied(row);
      if (!result.has(copy.id)) result.set(copy.id, copy);
    }
  }
  return [...result.values()];
}

// remember must save its rows before the upload starts. Pass them back as sent on the next try.
export async function exchange(token: string, base: Entry[], local: Entry[],
    sent: Entry[] = [], remember: (sent: Entry[]) => Promise<void> = async () => {},
    onConfirmed?: (slots: string[], shared?:SharedTimes) => void, merge = false) {
  async function request(body?: string) {
    const response = await fetch("/api/tasks", {
      method: body ? "PUT" : "GET", body, redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      signal: timeoutSignal(6000),
    }).catch(() => retry("Cannot reach the server. Local edits kept."));
    if (response.status === 409) retry("Another device saved changes. Retry sync.");
    if ([408,500,502,503,504].includes(response.status))
      retry("Server temporarily unavailable. Local edits kept.");
    if (response.status === 429) pause("Server limit reached. Sync paused until you restart it after reset.");
    if (!response.ok) pause("Sync unavailable. Check the server and access key.");
    const bodyText = await response.text().catch(() => retry("Connection interrupted. Local edits kept."));
    try {
      const { version, rows, confirmed = [], shared } = JSON.parse(bodyText);
      if (!Array.isArray(confirmed) || confirmed.length > 2 || confirmed.some(slot =>
        typeof slot !== "string" || !/^\d{4}-\d{2}-\d{2} (Morning|Evening)$/.test(slot)))
        throw Error("Invalid check-in status");
      if (!Number.isSafeInteger(version) || version < 0) throw Error("Invalid sync response");
      return { version, rows: checked(rows), confirmed, shared:shared===undefined ? undefined : checkedTimes(shared) };
    } catch (error) {
      if (error instanceof SyntaxError) pause("Invalid server response. Sync paused.");
      pause(error instanceof Error ? error.message : "Invalid sync response");
    }
  }
  const server = await request();
  let {confirmed,shared} = server;
  if (!merge) checkHistory(base, server.rows);
  const rows = merge ? rejoin(base, local, server.rows) : reconcile(base, local, server.rows, sent);
  if (!equal(rows, server.rows)) {
    const known = new Set([...base, ...sent].map(row => JSON.stringify(row)));
    const uploads = new Set(rows.map(row => JSON.stringify(row)));
    await remember([...sent, ...local.filter(row => {
      const text = JSON.stringify(row);
      return uploads.has(text) && !known.has(text);
    })]);
    const saved = await request(JSON.stringify({version: server.version, rows}));
    if (!equal(saved.rows, rows) || saved.version !== server.version + 1)
      pause("Could not verify sync. Sync paused.");
    confirmed = saved.confirmed;
    shared = saved.shared;
  }
  onConfirmed?.(confirmed,shared);
  return rows;
}
