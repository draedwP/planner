import { addDays, dayKey, timeKey } from "../calendar.ts";
import type { Entry } from "../plan.ts";

// Suggests what to start today. Pure and read-only: it returns the given rows untouched.
// The same rows, time and motivation always give the same answer.
export const LIMIT = 3;
const HOUR = 3_600_000;

export type Motivation = "low" | "normal"; // Told by the user, never guessed.

// In order of priority.
const reasons = ["due-soon", "planned-now", "overdue", "approaching", "carried-over", "planned-later", "open"] as const;
export type Reason = (typeof reasons)[number];

export type Suggestion = Readonly<{
  task: Entry;
  reason: Reason;
  why: string; // One plain sentence with the fact behind the choice.
  step: string | null; // What to do first.
  smaller: boolean; // The step was made smaller because the task was postponed at least twice.
  minutes: 5 | 25; // Suggested focus session.
  start: string;
}>;
export type Plan = Readonly<{ main: Suggestion | null; extras: readonly Suggestion[] }>;

// save() counts a move only when planned work goes to a later time.
export function isPostponed(task: Entry): boolean {
  return task.moves >= 2;
}

function when(iso: string, today: string): string {
  const day = dayKey(iso);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const names = new Map([[addDays(today, -1), "yesterday"], [today, "today"], [addDays(today, 1), "tomorrow"]]);
  const date = Number(day.slice(8)) + " " + months[Number(day.slice(5, 7)) - 1] +
    (day.slice(0, 4) === today.slice(0, 4) ? "" : " " + day.slice(0, 4));
  return (names.get(day) ?? date) + " at " + timeKey(iso);
}

type Ranked = { task: Entry; reason: Reason; why: string; order: number };

function rank(task: Entry, now: number, today: string): Ranked | null {
  const { plannedAt, dueAt } = task;
  const due = dueAt ? Date.parse(dueAt) : Infinity;
  const planned = plannedAt ? Date.parse(plannedAt) : Infinity;
  const plannedDay = plannedAt ? dayKey(plannedAt) : null;
  const pick = (reason: Reason, why: string, order: number) => ({ task, reason, why, order });

  const later = plannedDay !== null && plannedDay > today;
  if (later && planned <= due) return null; // Trust the plan for another day if it meets the deadline.
  if (due >= now && due - now <= 24 * HOUR)
    return pick("due-soon", "Due " + when(dueAt!, today) + (later ? ", before its planned start." : "."), due);
  if (later) return null;
  if (plannedDay === today && planned <= now + HOUR)
    return pick("planned-now", "Planned for " + when(plannedAt!, today) + ".", planned);
  // The most recent comes first, because it is the most likely to still matter.
  if (due < now) return pick("overdue", "The deadline was " + when(dueAt!, today) + ".", -due);
  if (due - now <= 72 * HOUR) return pick("approaching", "Due " + when(dueAt!, today) + ".", due);
  if (plannedDay && plannedDay < today)
    return pick("carried-over", "Planned earlier and still open.", -planned);
  if (plannedDay) return pick("planned-later", "Planned for " + when(plannedAt!, today) + ".", planned);
  return pick("open", dueAt ? "Due " + when(dueAt, today) + "." : "Open, with no date set.", due);
}

function compare(a: Ranked, b: Ranked): number {
  if (a.reason !== b.reason) return reasons.indexOf(a.reason) - reasons.indexOf(b.reason);
  if (a.order !== b.order) return a.order < b.order ? -1 : 1;
  // A task with a written next step is easier to start.
  const ready = Number(!a.task.nextStep) - Number(!b.task.nextStep);
  return ready || (a.task.id < b.task.id ? -1 : Number(a.task.id > b.task.id));
}

const catchUp = (item: Ranked) => item.reason === "overdue" || item.reason === "carried-over";

// repeat() names occurrences id, id:1, id:2. Only the latest missed one is suggested.
function replaced(item: Ranked, all: readonly Ranked[]): boolean {
  const series = (task: Entry) => task.id.replace(/:\d+$/, "");
  const { task } = item;
  return catchUp(item) && task.plannedAt !== null && all.some((other) =>
    other.task.plannedAt !== null && series(other.task) === series(task) &&
    Date.parse(other.task.plannedAt) > Date.parse(task.plannedAt!));
}

function suggest({ task, reason, why }: Ranked, motivation: Motivation): Suggestion {
  const smaller = isPostponed(task);
  const next = task.nextStep?.trim() || null;
  const short = smaller || motivation === "low";
  return {
    task, reason, why, smaller,
    step: !smaller ? next
      : next ? "Do just the first two minutes of “" + next + "”."
      : "Open what you need for “" + task.title + "” and write down one small step.",
    minutes: short ? 5 : 25,
    start: short ? "Start with five minutes. Stopping after that is fine." : "Focus for 25 minutes.",
  };
}

export function coach(rows: readonly Entry[], now: number, motivation: Motivation = "normal"): Plan {
  const today = dayKey(new Date(now).toISOString());
  const all = rows.filter((task) => !task.done && !task.event)
    .flatMap((task) => rank(task, now, today) ?? []);
  const ranked = all.filter((item) => !replaced(item, all)).sort(compare);
  // One catch-up task at a time, so a backlog cannot crowd out today. Others only fill gaps.
  const firstCatchUp = ranked.find(catchUp);
  const waiting = ranked.filter((item) => catchUp(item) && item !== firstCatchUp);
  const chosen = [...ranked.filter((item) => !waiting.includes(item)), ...waiting].slice(0, LIMIT);
  const [main = null, ...extras] = chosen.map((item) => suggest(item, motivation));
  return { main, extras };
}

// Describe what a saved change achieved. Call it with the row before and after saving.
export function acknowledge(before: Entry, after: Entry): string | null {
  if (before.id !== after.id || before.event || before.done) return null;
  if (after.done) return "“" + after.title + "” is finished.";
  if (after.nextStep && after.nextStep !== before.nextStep)
    return "Progress saved. Next: “" + after.nextStep + "”. The task stays open.";
  if (after.plannedAt && after.plannedAt !== before.plannedAt)
    return "New start saved." + (after.dueAt && after.dueAt === before.dueAt ? " The deadline is unchanged." : "");
  return null;
}
