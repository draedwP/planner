import { DatabaseSync } from "node:sqlite";
import worker, { Planner } from "../cloud/worker.ts";

export const key = "a".repeat(64);
export const row = (id: string, changes = {}) => ({ id, title: "Synthetic " + id, nextStep: null, revision: 1,
  plannedAt: null, dueAt: null, done: false, moves: 0, event: false, ...changes });

// The Durable Object's storage, backed by node:sqlite.
export function planner() {
  const db = new DatabaseSync(":memory:");
  const fault = { on: "" }; // A query containing this text fails.
  const exec = (query: string, ...values: (string | number)[]) => {
    if (fault.on && query.includes(fault.on)) throw Error("Synthetic storage failure");
    if (!values.length && query.includes(";")) { db.exec(query); return { toArray: () => [], rowsWritten: 0 }; }
    const statement = db.prepare(query);
    const rows = statement.all(...values) as Record<string, string | number>[];
    return { toArray: () => rows, rowsWritten: Number((db.prepare("SELECT changes() AS n").get() as { n: number }).n) };
  };
  const transactionSync = <T>(work: () => T) => {
    db.exec("BEGIN");
    try { const result = work(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  };
  const object = new Planner({ storage: { sql: { exec }, transactionSync } }, { DAYMARK_KEY: key } as never);
  const send = (path: string, method = "GET", body?: unknown, token = key) => object.fetch(new Request("https://daymark.example.test" + path,
    { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: "Bearer " + token } }));
  return { fault, object, send, tick: () => worker.scheduled({}, { DAYMARK_KEY: key, PLANNER: { idFromName: () => ({}), get: () => object } } as never) };
}
