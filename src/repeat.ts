import { addDays, dayKey, timeKey, toUtc } from "./calendar.ts";
import { save, type Entry } from "./plan.ts";

// Expand once at creation. Each row participates in ordinary revision checks.
// Derive IDs before committing so retrying the same submission cannot duplicate it.
export function repeat(rows: Entry[], first: Entry, interval: number, count: number) {
  if (!interval) return save(rows, first);
  if (first.event || first.revision || first.done || ![1, 7].includes(interval))
    throw Error("Only new tasks can repeat daily or weekly.");
  if (!first.plannedAt) throw Error("Choose a planned start for the first occurrence.");
  if (!Number.isInteger(count) || count < 2 || count > 52)
    throw Error("Choose between 2 and 52 occurrences.");

  let result = save(rows, first);
  for (let i = 1; i < count; i++) {
    function shift(instant: string, label: string) {
      const day = addDays(dayKey(instant), i * interval);
      try {
        return toUtc(day, timeKey(instant));
      } catch {
        throw Error(label + " at " + timeKey(instant) + " on " + day + " is skipped or repeated in Tallinn. Choose another time.");
      }
    }
    result = save(result, {
      ...first,
      id: first.id + ":" + i,
      plannedAt: shift(first.plannedAt, "Planned start"),
      dueAt: first.dueAt && shift(first.dueAt, "Deadline"),
    });
  }
  return result;
}
