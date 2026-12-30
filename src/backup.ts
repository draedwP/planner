import type { Entry } from "./plan.ts";
import { checked } from "./sync.ts";

const format = "daymark-backup";
const limit = 10_000_000; // Several times the largest planner that private sync accepts.

export function backupRows(rows: readonly Entry[], includeEvents = false): Entry[] {
  return [...rows].filter(row => includeEvents || !row.event);
}

export function encodeBackup(rows: Entry[], savedAt: string) {
  return JSON.stringify({ format, version: 1, savedAt, rows: checked(rows) }, null, 1);
}

export function decodeBackup(text: string): { savedAt: string; rows: Entry[] } {
  if (text.length > limit) throw Error("Choose a Daymark backup under 10 MB.");
  let value;
  try { value = JSON.parse(text); }
  catch { throw Error("This file is damaged or is not a Daymark backup."); }
  if (value?.format !== format) throw Error("This file is not a Daymark backup.");
  if (value.version !== 1) throw Error("This backup needs a newer version of Daymark.");
  if (typeof value.savedAt !== "string" || Number.isNaN(Date.parse(value.savedAt)))
    throw Error("This backup is damaged. Nothing was changed.");
  try { return { savedAt: value.savedAt, rows: checked(value.rows) }; }
  catch { throw Error("This backup is damaged. Nothing was changed."); }
}

// Add only what is missing. A backup never replaces, reopens or undeletes a current item.
export function mergeBackup(rows: Entry[], backup: Entry[]) {
  const current = new Map(rows.map(row => [row.id, JSON.stringify(row)]));
  const added = backup.filter(row => !current.has(row.id) && !row.deleted);
  const kept = backup.filter(row => current.has(row.id) && current.get(row.id) !== JSON.stringify(row));
  return { rows: [...rows, ...added], added: added.length, kept: kept.length };
}

// Checks only what the app needs to start. Throws instead of hiding a damaged planner.
export function readable(raw: string) {
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.rows) ||
      data.rows.some((row: Entry | null) => typeof row?.id !== "string" || typeof row.title !== "string"))
    throw Error("Unreadable planner");
  return data;
}
