import { dayKey } from "./calendar.ts";
import type { Task } from "./check-in.ts";

export type Entry = Task & {
  event: boolean;
  moves: number;
  area?: string;
  estimateMinutes?: number;
};

export function validateDetails({area,estimateMinutes,event}: Entry) {
  if (event && (area !== undefined || estimateMinutes !== undefined))
    throw Error("Only tasks can have an area or estimate.");
  if (area !== undefined && (typeof area !== "string" || !area.trim() ||
      area !== area.trim() || area.length > 60 || /[\r\n]/.test(area)))
    throw Error("Use up to 60 characters for the area.");
  if (estimateMinutes !== undefined && (!Number.isSafeInteger(estimateMinutes) || estimateMinutes < 1))
    throw Error("Enter a positive whole number of minutes.");
}

export function taskDetails(task: Entry) {
  return [task.area, task.estimateMinutes && task.estimateMinutes + " min"].filter(Boolean).join(" · ");
}

// repeat() names later occurrences after the first one: id, id:1, id:2.
function series(t: Entry) {
  return t.id.replace(/:\d+$/, "");
}
export function todayPlan(rows: Entry[], day: string, now: number) {
  const tasks = rows.filter((t) => !t.done && !t.event);
  const dated = tasks
    .filter((t) => t.dueAt)
    .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!));
  const deadline = dated.find((t) => Date.parse(t.dueAt!) >= now);
  const overdue = dated.filter((t) => Date.parse(t.dueAt!) < now);
  const ready = tasks.filter((t) => !t.plannedAt || dayKey(t.plannedAt) <= day);
  // A later open occurrence of the same series replaces a missed one. Tasks still lists both.
  const replaced = (t: Entry) => t.plannedAt && dayKey(t.plannedAt) < day &&
    ready.some((other) => other.plannedAt && series(other) === series(t) &&
      Date.parse(other.plannedAt) > Date.parse(t.plannedAt!));
  const picks = ready
    .filter((t) => !replaced(t))
    .sort((a, b) => {
      if (a.plannedAt && b.plannedAt) return Date.parse(a.plannedAt) - Date.parse(b.plannedAt);
      return Number(!a.plannedAt) - Number(!b.plannedAt); // Unplanned tasks come last.
    })
    .slice(0, 3);
  return { deadline, overdue, picks };
}
export function save(rows: Entry[], input: Entry) {
  validateDetails(input);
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
