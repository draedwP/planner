import { addDays, dayKey, timeKey, toUtc } from "../calendar.ts";
import type { Entry } from "../plan.ts";

// Pure rules: which reminders exist for these rows, and when. Instants are epoch milliseconds.
export const MINUTE = 60_000;
export const DAY = 1440 * MINUTE;

export type TaskSettings = Readonly<{
  muted?: boolean;
  plannedLeads?: readonly number[];
  deadlineLeads?: readonly number[];
}>;
export type Settings = Readonly<{
  plannedLeads: readonly number[]; // Minutes before the planned start. 0 is the start itself.
  deadlineLeads: readonly number[]; // Minutes before the deadline.
  overdue: boolean;
  morning: string | null; // HH:mm in Tallinn, or null for off.
  evening: string | null;
  tasks: Readonly<Record<string, TaskSettings>>; // Overrides by task ID.
}>;
export const defaults: Settings = {
  plannedLeads: [0],
  deadlineLeads: [1440, 60, 15],
  overdue: true,
  morning: "08:30",
  evening: "20:30",
  tasks: {},
};

export type Reminder = Readonly<{
  key: string; // Identical inputs always give the same key. This is what prevents duplicates.
  group: string; // Only the newest reminder in a group matters.
  kind: "planned" | "deadline" | "overdue" | "morning" | "evening";
  taskId: string | null;
  title: string;
  at: number; // When to remind.
  target: number; // The planned start, deadline or check-in time it is about.
}>;

export function checkedSettings(value: Settings): Settings {
  const leads = (list: unknown) =>
    Array.isArray(list) && list.length <= 10 &&
    list.every((n) => Number.isInteger(n) && n >= 0 && n <= 28 * 1440);
  const time = (text: unknown) =>
    text === null || (typeof text === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(text));
  if (!value || !leads(value.plannedLeads) || !leads(value.deadlineLeads))
    throw new RangeError("Use up to 10 reminder times, each at most 28 days ahead.");
  if (!time(value.morning) || !time(value.evening) ||
      (value.morning && value.evening && value.morning >= value.evening))
    throw new RangeError("Choose a morning time before the evening time.");
  if (typeof value.overdue !== "boolean" || !value.tasks || typeof value.tasks !== "object" ||
      Object.values(value.tasks).some((task) => !task || typeof task !== "object" ||
        (task.muted !== undefined && typeof task.muted !== "boolean") ||
        (task.plannedLeads !== undefined && !leads(task.plannedLeads)) ||
        (task.deadlineLeads !== undefined && !leads(task.deadlineLeads))))
    throw new RangeError("Invalid reminder settings.");
  return value;
}

export function tallinnDay(now: number) {
  return dayKey(new Date(now).toISOString());
}

// A daily time must exist exactly once every day. Counting one hour on from the previous
// local hour turns a skipped 03:30 into 04:30, and picks the first of two repeated 03:30s.
export function dailyInstant(day: string, time: string): number {
  try {
    return Date.parse(toUtc(day, time));
  } catch (error) {
    const hour = Number(time.slice(0, 2));
    if (!hour) throw error;
    const previous = String(hour - 1).padStart(2, "0") + time.slice(2);
    return Date.parse(toUtc(day, previous)) + 60 * MINUTE;
  }
}

// Matches the overdue rule in todayPlan: the deadline instant itself is not overdue yet.
export function overdueTasks(rows: readonly Entry[], now: number): Entry[] {
  return rows
    .filter((t) => !t.done && !t.event && t.dueAt && Date.parse(t.dueAt) < now)
    .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!));
}

// Every reminder for open rows, past and future, plus check-ins on the given Tallinn days.
export function reminders(rows: readonly Entry[], settings: Settings, days: readonly string[]): Reminder[] {
  const found = new Map<string, Reminder>();
  function add(kind: Reminder["kind"], taskId: string | null, title: string, target: number, lead: number) {
    if (!Number.isFinite(target)) return;
    const key = JSON.stringify([kind, taskId, new Date(target).toISOString(), lead]);
    const family = kind === "overdue" ? "deadline" : kind;
    const group = JSON.stringify(taskId === null ? ["daily"] : [family, taskId]);
    found.set(key, { key, group, kind, taskId, title, target, at: target - lead * MINUTE });
  }
  for (const row of rows) {
    const own = Object.hasOwn(settings.tasks, row.id) ? settings.tasks[row.id] : undefined;
    if (row.done || own?.muted) continue;
    if (row.plannedAt) {
      for (const lead of own?.plannedLeads ?? (row.dueAt ? undefined : row.remindBefore) ?? settings.plannedLeads)
        add("planned", row.id, row.title, Date.parse(row.plannedAt), lead);
    }
    if (row.dueAt && !row.event) {
      const due = Date.parse(row.dueAt);
      for (const lead of own?.deadlineLeads ?? row.remindBefore ?? settings.deadlineLeads)
        add("deadline", row.id, row.title, due, lead);
      if (settings.overdue) add("overdue", row.id, row.title, due, -1); // One minute after.
    }
  }
  for (const day of days) {
    for (const kind of ["morning", "evening"] as const) {
      const time = settings[kind];
      if (time) add(kind, null, kind === "morning" ? "Morning check-in" : "Evening check-in",
        dailyInstant(day, time), 0);
    }
  }
  return [...found.values()].sort((a, b) => a.at - b.at);
}

export function daysBetween(from: number, until: number): string[] {
  const days = [];
  for (let day = tallinnDay(from); day <= tallinnDay(until); day = addDays(day, 1)) days.push(day);
  return days;
}

export function localTime(ms: number, now: number): string {
  const iso = new Date(ms).toISOString();
  const day = dayKey(iso);
  return (day === tallinnDay(now) ? "" : day + " ") + timeKey(iso);
}
