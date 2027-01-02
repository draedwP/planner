import { dayKey, timeKey, toUtc, addDays } from "./calendar.ts";
import { coach } from "./coach/coach.ts";
import { answer } from "./daily.ts";
import { calendarCategories, reminderText, remove, save, seriesFrom, taskDetails, type CalendarCategory, type Entry } from "./plan.ts";
import { repeat } from "./repeat.ts";

// The only changes a chat can propose. Every one needs an ID and the revision the chat last saw.
type Target = { id: string; expectedRevision: number };
type Details = { title?: string; nextStep?: string | null; area?: string | null; estimateMinutes?: number | null; category?: CalendarCategory | null };
export type Action =
  | { kind: "add"; title: string; plannedAt?: string; dueAt?: string;
      repeat?: { every: "day" | "week"; count: number } } & Details
  | { kind: "edit" } & Target & Details
  | { kind: "complete" | "delete" | "delete-series" } & Target
  | { kind: "progress"; nextStep: string } & Target
  | { kind: "reschedule"; plannedAt: string } & Target
  | { kind: "set-deadline"; dueAt: string | null } & Target
  | { kind: "set-reminder"; remindBefore: number[] | null } & Target
  | { kind: "break-down"; steps: string[] } & Target;

const target = ["id", "expectedRevision"];
const details = ["title", "nextStep", "area", "estimateMinutes", "category"];
const fields: Record<Action["kind"], { required: string[]; optional?: string[] }> = {
  add: { required: ["title"], optional: ["nextStep", "area", "estimateMinutes", "category", "plannedAt", "dueAt", "repeat"] },
  edit: { required: target, optional: details },
  complete: { required: target },
  progress: { required: [...target, "nextStep"] },
  reschedule: { required: [...target, "plannedAt"] },
  "set-deadline": { required: [...target, "dueAt"] },
  "set-reminder": { required: [...target, "remindBefore"] },
  "break-down": { required: [...target, "steps"] },
  delete: { required: target },
  "delete-series": { required: target },
};
export const kinds = Object.keys(fields) as Action["kind"][];

function text(value: unknown, name: string, limit: number) {
  if (typeof value !== "string" || !value.trim() || value.length > limit || /\p{Cc}/u.test(value))
    throw Error(name + " must be one line of 1 to " + limit + " characters.");
  return value.trim();
}

function instant(value: unknown, name: string) {
  const match = typeof value === "string" && /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(value);
  if (!match) throw Error(name + " must be a Tallinn local time as YYYY-MM-DD HH:mm.");
  try { return toUtc(match[1], match[2]); }
  catch { throw Error(name + " is not a real or unique Tallinn time. Choose another time."); }
}

export function localTime(iso: string) {
  return dayKey(iso) + " " + timeKey(iso);
}
function spoken(iso: string) {
  const day = dayKey(iso);
  return new Date(day + "T12:00Z").toLocaleDateString("en-GB",
    { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) + " " + timeKey(iso);
}

function changes(input: Record<string, unknown>) {
  const result: { -readonly [K in keyof Entry]?: Entry[K] } = {};
  if (input.title !== undefined) result.title = text(input.title, "title", 180);
  if (input.nextStep !== undefined) result.nextStep = input.nextStep === null ? null : text(input.nextStep, "nextStep", 300);
  if (input.area !== undefined) result.area = input.area === null ? undefined : text(input.area, "area", 60);
  if (input.estimateMinutes !== undefined) {
    const minutes = input.estimateMinutes;
    if (minutes !== null && (!Number.isInteger(minutes) || Number(minutes) < 1 || Number(minutes) > 10_000))
      throw Error("estimateMinutes must be a whole number of minutes.");
    result.estimateMinutes = minutes === null ? undefined : Number(minutes);
  }
  if (input.category !== undefined) {
    if (input.category !== null && !calendarCategories.includes(input.category as CalendarCategory))
      throw Error("category must be work, university or personal.");
    result.category = input.category === null ? undefined : input.category as CalendarCategory;
  }
  return result;
}

export type Step = Readonly<{ before: Entry | null; after: Entry }>;
export type Proposal = Readonly<{ summary: string; steps: readonly Step[] }>;

// Work out exactly what an action would change. Nothing is saved here.
export function propose(rows: Entry[], value: unknown, now: number, id: string): Proposal {
  const input = (value ?? {}) as Record<string, unknown>;
  const kind = input.kind as Action["kind"];
  if (!Object.hasOwn(fields, String(kind))) throw Error("Unknown kind. Use one of: " + kinds.join(", ") + ".");
  const { required, optional = [] } = fields[kind];
  for (const name of required) if (input[name] === undefined) throw Error(kind + " needs " + name + ".");
  for (const name of Object.keys(input))
    if (name !== "kind" && !required.includes(name) && !optional.includes(name)) throw Error(kind + " does not use " + name + ".");

  const notes: string[] = [];
  const parts: string[] = [];
  const late = (iso: string | null, name: string) => {
    if (iso && Date.parse(iso) < now) notes.push("Note: this " + name + " is in the past");
  };
  const order = (task: Entry) => {
    if (task.plannedAt && task.dueAt && task.plannedAt > task.dueAt) notes.push("Note: the start is after the deadline");
  };
  let next: Entry[];

  if (kind === "add") {
    const first: Entry = {
      id, nextStep: null, revision: 0, done: false, moves: 0, event: false, ...changes(input), title: text(input.title, "title", 180),
      plannedAt: input.plannedAt === undefined ? null : instant(input.plannedAt, "plannedAt"),
      dueAt: input.dueAt === undefined ? null : instant(input.dueAt, "dueAt"),
    };
    const rule = input.repeat as { every?: unknown; count?: unknown } | undefined;
    if (rule !== undefined && (!rule || !["day", "week"].includes(String(rule.every)) ||
        Object.keys(rule).some(name => !["every", "count"].includes(name)))) throw Error("repeat needs every (day or week) and count (2 to 52).");
    if (rule && !first.plannedAt) throw Error("A repeating task needs plannedAt for its first occurrence.");
    next = repeat(rows, first, rule ? (rule.every === "week" ? 7 : 1) : 0, Number(rule?.count ?? 1));
    parts.push("Add task “" + first.title + "”");
    if (first.nextStep) parts.push("next step “" + first.nextStep + "”");
    if (taskDetails(first)) parts.push(taskDetails(first));
    if (first.plannedAt) parts.push("starts " + spoken(first.plannedAt));
    if (first.dueAt) parts.push("deadline " + spoken(first.dueAt));
    if (rule) parts.push("repeats every " + rule.every + ", " + rule.count + " times, last " + spoken(next.at(-1)!.plannedAt!));
    if (rows.some(row => !row.done && !row.event && row.title.toLowerCase() === first.title.toLowerCase()))
      notes.push("Note: an open task with this title already exists");
    late(first.plannedAt, "start"); late(first.dueAt, "deadline"); order(first);
  } else {
    const matches = rows.filter(row => row.id === input.id);
    const task = matches[0];
    if (matches.length !== 1 || task.deleted) throw Error("No such task. List the tasks again and use an ID from there.");
    if (task.event) throw Error("Fixed calendar events can only be changed in Daymark.");
    if (task.revision !== input.expectedRevision) throw Error("This task changed. List the tasks again and check its latest version.");
    if (task.done && kind !== "delete") throw Error("This task is already complete.");
    const base = { id: task.id, expectedRevision: task.revision };
    const name = "“" + task.title + "”";
    const when = task.plannedAt ? " (" + spoken(task.plannedAt) + ")" : "";
    const later = seriesFrom(rows, task).filter(row => row.id !== task.id);
    const only = later.length || /:\d+$/.test(task.id) ? "only this occurrence" : null;
    if (kind === "complete") {
      next = answer(rows, { ...base, kind });
      parts.push("Mark " + name + when + " complete");
      if (only) parts.push(only);
    } else if (kind === "progress") {
      const step = text(input.nextStep, "nextStep", 300);
      next = answer(rows, { ...base, kind, nextStep: step });
      parts.push("Record progress on " + name + when, "keep it open", "next step “" + step + "”");
    } else if (kind === "break-down") {
      const steps = input.steps;
      if (!Array.isArray(steps) || !steps.length || steps.length > 7) throw Error("steps needs 1 to 7 short steps.");
      const clean = steps.map(step => text(step, "Each step", 300));
      next = answer(rows, { ...base, kind: "progress", nextStep: clean[0] });
      parts.push("Set the first step of " + name + when + " to “" + clean[0] + "”");
      if (clean.length > 1) notes.push("Only the first step is saved. Later steps stay in this chat");
    } else if (kind === "reschedule") {
      const plannedAt = instant(input.plannedAt, "plannedAt");
      if (plannedAt === task.plannedAt) throw Error("Nothing would change.");
      next = answer(rows, { ...base, kind, plannedAt });
      parts.push("Move " + name, "start " + (task.plannedAt ? spoken(task.plannedAt) + " → " : "") + spoken(plannedAt));
      if (task.dueAt) parts.push("deadline stays " + spoken(task.dueAt));
      if (only) parts.push(only);
      late(plannedAt, "start"); order({ ...task, plannedAt });
    } else if (kind === "delete" || kind === "delete-series") {
      const series = kind === "delete-series";
      if (series && !later.length) throw Error("No later open occurrences. Use delete for this task.");
      const items = series ? [task, ...later] : [task];
      next = remove(rows, items);
      parts.push(series ? "Delete " + items.length + " open occurrences of " + name : "Delete " + name + when);
      if (series) parts.push("from " + spoken(task.plannedAt!) + " to " + spoken(later.at(-1)!.plannedAt!));
      else if (only) parts.push(only);
    } else {
      let patch: Partial<Entry>;
      if (kind === "set-deadline") {
        const dueAt = input.dueAt === null ? null : instant(input.dueAt, "dueAt");
        patch = { dueAt };
        parts.push("Change the deadline of " + name + when, (task.dueAt ? spoken(task.dueAt) : "none") + " → " + (dueAt ? spoken(dueAt) : "none"));
        late(dueAt, "deadline"); order({ ...task, dueAt });
      } else if (kind === "set-reminder") {
        const list = input.remindBefore;
        if (list !== null && !Array.isArray(list)) throw Error("remindBefore needs a list of minutes, or null for the usual reminders.");
        const at = task.dueAt ?? task.plannedAt;
        if (!at) throw Error("This task has no start or deadline to remind about. Set one first.");
        const leads = list === null ? undefined : [...list as number[]].sort((a, b) => b - a);
        patch = { remindBefore: leads };
        parts.push("Change reminders of " + name, leads ? reminderText(leads) + (task.dueAt ? " the deadline " : " the start ") + spoken(at) : "Usual reminders");
        if (leads?.some(n => Date.parse(at) - n * 60_000 < now)) notes.push("Note: a reminder time has already passed");
        if (!task.dueAt) notes.push("Note: start reminders appear only while Daymark is open");
      } else {
        patch = changes(input);
        if (!Object.keys(patch).length) throw Error("edit needs at least one of: " + details.join(", ") + ".");
        parts.push("Edit " + name + when, ...Object.entries(patch).map(([field, to]) =>
          field + ": " + (task[field as keyof Entry] ?? "none") + " → " + (to ?? "none")));
      }
      next = save(rows, { ...task, ...patch });
      if (JSON.stringify({ ...next.find(row => row.id === task.id), revision: task.revision }) === JSON.stringify(task))
        throw Error("Nothing would change.");
    }
  }
  const old = new Map(rows.map(row => [row.id, row]));
  const steps = next.filter(row => old.get(row.id) !== row).map(after => ({ before: old.get(after.id) ?? null, after }));
  return { summary: [...parts, ...notes].join(" · "), steps };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function isApplied(rows: Entry[], steps: readonly Step[]) {
  const current = new Map(rows.map(row => [row.id, row]));
  return steps.every(({ after }) => same(current.get(after.id), after));
}

// Replace exactly the rows that were previewed. Any newer edit to one of them stops everything.
export function applySteps(rows: Entry[], steps: readonly Step[]) {
  const current = new Map(rows.map(row => [row.id, row]));
  if (steps.some(({ before, after }) => !same(current.get(after.id) ?? null, before)))
    throw Error("The task changed after the preview. Nothing was saved. List the tasks and preview again.");
  for (const { after } of steps) current.set(after.id, after);
  return [...current.values()];
}

export function reverse(steps: readonly Step[]): Step[] {
  return steps.map(({ before, after }) => ({
    before: after,
    after: before ? { ...before, revision: after.revision + 1 } : remove([after], [after])[0],
  }));
}

export const filters = ["today", "overdue", "upcoming", "all", "completed"] as const;

// Times are Tallinn local, so a chat never converts time zones itself.
export function listTasks(rows: Entry[], filter: (typeof filters)[number], query: string, now: number) {
  const iso = new Date(now).toISOString(), today = dayKey(iso), limit = 60;
  const live = rows.filter(row => !row.deleted && (filter === "completed" ? row.done : !row.done));
  const plan = coach(live, now);
  const main = filter === "completed" ? undefined : plan.main?.task.id;
  const suggested = new Set([main, ...plan.extras.map(item => item.task.id)]);
  const on = (row: Entry, test: (day: string) => boolean) =>
    [row.plannedAt, row.dueAt].some(time => time !== null && test(dayKey(time)));
  const overdue = (row: Entry) => !row.done && !row.event && !!row.dueAt && Date.parse(row.dueAt) < now;
  const words = query.toLowerCase().replaceAll("ё", "е").split(/\s+/).filter(Boolean);
  const found = live.filter(row => {
    if (filter === "today" && !suggested.has(row.id) && !on(row, day => day === today)) return false;
    if (filter === "overdue" && !overdue(row)) return false;
    if (filter === "upcoming" && !on(row, day => day >= today && day <= addDays(today, 14))) return false;
    const content = [row.title, row.nextStep, row.area].join(" ").toLowerCase().replaceAll("ё", "е");
    return words.every(word => content.includes(word));
  });
  const time = (row: Entry) => row.plannedAt ?? row.dueAt ?? "~";
  found.sort((a, b) => Number(b.id === main) - Number(a.id === main) ||
    (filter === "completed" ? (time(a) > time(b) ? -1 : Number(time(a) < time(b))) :
      (time(a) < time(b) ? -1 : Number(time(a) > time(b)))));
  return {
    now: localTime(iso) + " " + spoken(iso).slice(0, 3), timeZone: "Europe/Tallinn", total: found.length,
    ...(found.length > limit ? { note: "Showing the first " + limit + ". Add a query to narrow this down." } : {}),
    tasks: found.slice(0, limit).map(row => ({
      id: row.id, revision: row.revision, title: row.title,
      ...(row.nextStep ? { nextStep: row.nextStep } : {}),
      ...(row.area ? { area: row.area } : {}),
      ...(row.category ? { category: row.category } : {}),
      ...(row.estimateMinutes ? { estimateMinutes: row.estimateMinutes } : {}),
      ...(row.plannedAt ? { plannedAt: localTime(row.plannedAt) } : {}),
      ...(row.dueAt ? { dueAt: localTime(row.dueAt) } : {}),
      ...(row.remindBefore ? { remindBefore: row.remindBefore } : {}),
      ...(row.id === main ? { mainTask: true } : {}),
      ...(overdue(row) ? { overdue: true } : {}),
      ...(row.done ? { done: true } : {}),
      ...(row.event ? { fixedEvent: true } : {}),
      ...(/:\d+$/.test(row.id) || seriesFrom(live, row).length > 1 ? { repeats: true } : {}),
    })),
  };
}
