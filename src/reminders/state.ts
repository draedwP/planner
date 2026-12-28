import type { Entry } from "../plan.ts";
import {
  checkedSettings, daysBetween, defaults, MINUTE, DAY, reminders, tallinnDay,
  type Reminder, type Settings,
} from "./schedule.ts";

// Pure state transitions. The same code can run in a browser tab or on a server.
export const RECOVERY = 7 * DAY; // How far back a missed reminder is still delivered.
const LATE = 5 * MINUTE;
export const snoozeMinutes = [10, 30, 60] as const;
export type SnoozeMinutes = (typeof snoozeMinutes)[number];

// Task titles are looked up when shown, never stored here.
type Item = Readonly<{
  key: string;
  group: string;
  firedAt: number;
  missed: boolean;
  snoozes: number;
  until: number | null; // Hidden until then when snoozed.
}>;
export type State = Readonly<{
  settings: Settings;
  since: number; // Nothing scheduled before first use is delivered.
  seen: Readonly<Record<string, number>>; // Reminder key to its scheduled time.
  items: readonly Item[]; // Delivered and not dismissed.
}>;
export type Alert = Reminder & Omit<Item, "key" | "group">;

export function initialState(now: number): State {
  return { settings: defaults, since: now, seen: {}, items: [] };
}

export function parseState(raw: string | null, now: number): State {
  if (raw === null) return initialState(now);
  try {
    const state: State = JSON.parse(raw);
    checkedSettings(state.settings);
    const number = Number.isFinite;
    if (!number(state.since) || !state.seen || !Object.values(state.seen).every(number) ||
        !state.items.every((i) => typeof i.key === "string" && typeof i.group === "string" &&
          number(i.firedAt) && typeof i.missed === "boolean" && number(i.snoozes) &&
          (i.until === null || number(i.until)))) throw Error("Invalid reminder state");
    return state;
  } catch {
    return initialState(now); // since = now, so damaged history cannot replay old reminders.
  }
}

function current(rows: readonly Entry[], settings: Settings, now: number) {
  return new Map(reminders(rows, settings, [tallinnDay(now)]).map((r) => [r.key, r]));
}

// Mark everything that is due as seen and return what to deliver. Calling it again with the
// result delivers nothing. After an absence only the newest reminder per group is delivered.
export function collect(rows: readonly Entry[], state: State, now: number): { state: State; fired: Alert[] } {
  const all = current(rows, state.settings, now);
  const since = Math.min(state.since, now); // Recover if the clock was once set ahead.
  const oldest = Math.max(since, now - RECOVERY);
  const seen = Object.fromEntries(Object.entries(state.seen).filter(([, at]) => at >= now - 2 * RECOVERY));
  const newest = new Map<string, Reminder>();
  for (const reminder of all.values()) { // Sorted by time, so the last one wins.
    if (reminder.at > now || reminder.at < oldest || reminder.key in seen) continue;
    seen[reminder.key] = reminder.at;
    newest.set(reminder.group, reminder);
  }
  const fired: Alert[] = [];
  const items: Item[] = [];
  function deliver(reminder: Reminder, item: Item) {
    items.push(item);
    fired.push({ ...reminder, ...item });
  }
  for (const item of state.items) {
    if (newest.has(item.group) || item.firedAt < now - 2 * RECOVERY) continue;
    const reminder = all.get(item.key);
    // Keep items without a matching row: another tab may know about a newer row.
    if (reminder && item.until !== null && item.until <= now)
      deliver(reminder, { ...item, until: null, firedAt: now });
    else items.push(item);
  }
  for (const reminder of newest.values()) {
    const { key, group } = reminder;
    deliver(reminder, { key, group, firedAt: now, missed: now - reminder.at > LATE, snoozes: 0, until: null });
  }
  return { state: { ...state, since, seen, items }, fired: fired.sort((a, b) => a.at - b.at) };
}

// Finished, moved and muted tasks drop out here because their reminder no longer exists.
export function alerts(rows: readonly Entry[], state: State, now: number): Alert[] {
  const all = current(rows, state.settings, now);
  return state.items.flatMap((item) => {
    const reminder = all.get(item.key);
    return reminder ? [{ ...reminder, ...item }] : [];
  });
}

export function snooze(state: State, key: string, minutes: SnoozeMinutes, now: number): State {
  if (!snoozeMinutes.includes(minutes)) throw new RangeError("Snooze for 10, 30 or 60 minutes.");
  return {
    ...state,
    items: state.items.map((item) => item.key === key && item.until === null
      ? { ...item, until: now + minutes * MINUTE, snoozes: item.snoozes + 1 } : item),
  };
}

export function dismiss(state: State, key: string): State {
  return { ...state, items: state.items.filter((item) => item.key !== key) };
}

// Call collect first. Times that already passed under the new settings are not delivered.
export function configure(rows: readonly Entry[], state: State, settings: Settings, now: number): State {
  checkedSettings(settings);
  const passed = [...current(rows, settings, now).values()].filter((r) => r.at <= now);
  return { ...state, settings, seen: { ...state.seen, ...Object.fromEntries(passed.map((r) => [r.key, r.at])) } };
}

// Future deliveries in order, including snoozes. For timers and a future push scheduler.
export function upcoming(rows: readonly Entry[], state: State, now: number, until: number) {
  const scheduled = reminders(rows, state.settings, daysBetween(now, until))
    .filter((r) => r.at > now && !(r.key in state.seen));
  const snoozed = alerts(rows, state, now)
    .flatMap((a) => a.until === null ? [] : [{ ...a, at: a.until }]);
  return [...scheduled, ...snoozed].filter((r) => r.at <= until).sort((a, b) => a.at - b.at);
}
