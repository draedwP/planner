import { dayKey } from "./calendar.ts";
import type { Task } from "./check-in.ts";

export type Entry = Task & {
  event: boolean;
  moves: number;
  category?: CalendarCategory;
  area?: string;
  estimateMinutes?: number;
  remindBefore?: number[]; // Minutes before the deadline, or before the start without one.
  deleted?: true; // Kept as an empty, completed row so other devices learn about the deletion.
};

export const calendarCategories = ["work", "university", "personal"] as const;
export type CalendarCategory = (typeof calendarCategories)[number];
export const categoryLabels: Record<CalendarCategory, string> = {
  work: "Work", university: "University", personal: "Personal",
};
export function categoryOf(entry: Pick<Entry, "category">): CalendarCategory {
  return entry.category ?? "personal";
}

const removedTitle = "Deleted";

export function validateDetails({area,estimateMinutes,remindBefore,event,category}: Entry) {
  if (event && (area !== undefined || estimateMinutes !== undefined || remindBefore !== undefined))
    throw Error("Only tasks can have an area, estimate or own reminders.");
  if (category !== undefined && !calendarCategories.includes(category))
    throw Error("Choose Work, University or Personal as the calendar category.");
  if (remindBefore !== undefined && (!Array.isArray(remindBefore) || remindBefore.length > 5 ||
      new Set(remindBefore).size !== remindBefore.length ||
      remindBefore.some(n => !Number.isInteger(n) || n < 0 || n > 28 * 1440)))
    throw Error("Use up to 5 different reminder times, each at most 28 days ahead.");
  if (area !== undefined && (typeof area !== "string" || !area.trim() ||
      area !== area.trim() || area.length > 60 || /[\r\n]/.test(area)))
    throw Error("Use up to 60 characters for the area.");
  if (estimateMinutes !== undefined && (!Number.isSafeInteger(estimateMinutes) || estimateMinutes < 1))
    throw Error("Enter a positive whole number of minutes.");
}

export function validateRemoval(t: Entry) {
  if (t.deleted !== undefined && (t.deleted !== true || !t.done || t.title !== removedTitle || t.dueAt || t.nextStep))
    throw Error("Invalid deleted item.");
}

function lead(minutes: number) {
  if (!minutes) return "on time";
  const [size, unit] = minutes % 1440 === 0 ? [1440, " d"] : minutes % 60 === 0 ? [60, " h"] : [1, " min"];
  return minutes / size + unit + " before";
}
export function reminderText(leads: readonly number[]) {
  return leads.length ? "Reminds " + leads.map(lead).join(", ") : "No advance reminders";
}

export function taskDetails(task: Entry) {
  return [task.area, task.estimateMinutes && task.estimateMinutes + " min",
    task.remindBefore && (task.dueAt || task.plannedAt) && reminderText(task.remindBefore)].filter(Boolean).join(" · ");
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

// The item itself and, for a repeating task, its later open occurrences.
export function seriesFrom(rows: Entry[], item: Entry) {
  const index = (t: Entry) => t.id === series(t) ? 0 : Number(t.id.slice(series(t).length + 1));
  return rows.filter((t) => t.id === item.id || (!item.event && !t.event && !t.done &&
    series(t) === series(item) && index(t) > index(item)));
}

// Deletes all of the given items or none. They must still look the way the user saw them.
export function remove(rows: Entry[], items: Entry[]) {
  const seen = new Map(items.map((t) => [t.id, JSON.stringify(t)]));
  const found = rows.filter((t) => seen.has(t.id));
  if (found.length !== seen.size || found.some((t) => t.deleted || JSON.stringify(t) !== seen.get(t.id)))
    throw Error("This changed since you opened it. Close it and check the latest version.");
  return rows.map((t): Entry => !seen.has(t.id) ? t : {
    id: t.id, title: removedTitle, nextStep: null, revision: t.revision + 1,
    plannedAt: t.event ? t.plannedAt : null, dueAt: null, done: true, moves: 0, event: t.event, deleted: true,
  });
}

// Undo. Each item must still be in the state that deleting it left behind.
export function restore(rows: Entry[], items: Entry[]) {
  const original = new Map(items.map((t) => [t.id, t]));
  const found = rows.filter((t) => t.deleted && t.revision === (original.get(t.id)?.revision ?? NaN) + 1);
  if (found.length !== original.size) throw Error("These items changed since you deleted them.");
  return rows.map((t) => {
    const old = original.get(t.id);
    return old ? { ...old, revision: t.revision + 1 } : t;
  });
}
