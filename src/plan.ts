import { dayKey } from "./calendar.ts";
import type { Task } from "./check-in.ts";

export type Entry = Task & { event: boolean; moves: number };
export function todayPlan(rows: Entry[], day: string, now: number) {
  const tasks = rows.filter((t) => !t.done && !t.event);
  const dated = tasks
    .filter((t) => t.dueAt)
    .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!));
  const deadline = dated.find((t) => Date.parse(t.dueAt!) >= now);
  const overdue = dated.filter((t) => Date.parse(t.dueAt!) < now);
  const picks = tasks
    .filter((t) => !t.plannedAt || dayKey(t.plannedAt) <= day)
    .sort((a, b) => {
      if (a.plannedAt && b.plannedAt) return Date.parse(a.plannedAt) - Date.parse(b.plannedAt);
      return Number(!a.plannedAt) - Number(!b.plannedAt); // Unplanned tasks come last.
    })
    .slice(0, 3);
  return { deadline, overdue, picks };
}
export function save(rows: Entry[], input: Entry) {
  const old = rows.find((t) => t.id === input.id);
  if (!input.title.trim() || (input.event && !input.plannedAt))
    throw Error("Enter a title and a time for fixed events.");
  if (
    (old?.revision ?? 0) !== input.revision ||
    (old && old.event !== input.event)
  )
    throw Error("Reopen this item to edit its latest version.");
  const moved =
    !input.event &&
    old?.plannedAt &&
    input.plannedAt &&
    input.plannedAt > old.plannedAt;
  const next = {
    ...input,
    title: input.title.trim(),
    revision: input.revision + 1,
    moves: input.moves + Number(!!moved),
  };
  return old ? rows.map((t) => (t === old ? next : t)) : [...rows, next];
}
