import { dayKey, timeKey, toUtc } from "./calendar.ts";
import { applyCheckIn, type Change } from "./check-in.ts";
import { save, type Entry } from "./plan.ts";

export function period(iso: string, morning = "08:30", evening = "20:30") {
  const time = timeKey(iso);
  if (time < morning) return null;
  return dayKey(iso) + (time < evening ? " Morning" : " Evening");
}

export function answer(rows: Entry[], change: Change) {
  const expected = ["id", "expectedRevision", "kind"];
  if (change.kind === "progress") expected.push("nextStep");
  if (change.kind === "reschedule") expected.push("plannedAt");
  if (Object.keys(change).some(key => !expected.includes(key)))
    throw Error("Specify exactly one action.");
  const updated = applyCheckIn(rows, change);
  const old = rows.find(row => row.id === change.id)!;
  if (old.event || old.id.startsWith("import:")) throw Error("Choose a task instead of an event.");
  if (change.kind === "reschedule") {
    const instant = change.plannedAt;
    const canonical = toUtc(dayKey(instant), timeKey(instant));
    if (Date.parse(instant) !== Date.parse(canonical)) throw Error("Use whole minutes.");
    return save(rows, { ...old, plannedAt: canonical });
  }
  return save(rows, { ...old, done: updated.done, nextStep: updated.nextStep });
}
