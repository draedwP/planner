import type { Entry } from "../plan.ts";
import { browserChannel, permission, type Permission } from "./browser.ts";
import { coach } from "../coach/coach.ts";
import { checkInSlot, toMessages, type Channel } from "./channel.ts";
import { MINUTE, overdueTasks, type Settings } from "./schedule.ts";
import { withLock } from "../lock.ts";
import {
  alerts, collect, configure, dismiss, parseState, snooze, upcoming,
  type Alert, type SnoozeMinutes, type State,
} from "./state.ts";

export const storageKey = "daymark.reminders.1";

export type Snapshot = Readonly<{
  active: readonly Alert[]; // Show these in the app, whether or not a system notification appeared.
  snoozed: readonly Alert[];
  overdue: readonly Entry[];
  settings: Settings;
  permission: Permission;
  saved: boolean; // False when storage is unavailable and state lasts only for this page.
}>;
export type Options = {
  readRows: () => readonly Entry[]; // Read the latest saved rows, not a cached copy.
  readAnswered?: () => string | undefined;
  channels?: readonly Channel[]; // Tried in order until one accepts the message.
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  lock?: (work: () => void) => Promise<void>;
  now?: () => number;
  events?: EventTarget;
};

function browserStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
async function browserLock(work: () => void) {
  // Use the same Web Locks fallback as planner saves and recovery. Without it,
  // older Safari/webviews can let two tabs claim the same reminder at once.
  await withLock(storageKey, work);
}

export function createReminders({
  readRows, readAnswered, channels = [browserChannel], storage = browserStorage(), lock = browserLock,
  now = Date.now, events = globalThis.window,
}: Options) {
  let memory: string | null = null; // The state as last read or written by this page.
  let saved = storage !== null;
  const listeners = new Set<() => void>();

  function load(): State {
    if (saved) {
      try { memory = storage!.getItem(storageKey); } catch { saved = false; }
    }
    return parseState(memory, now());
  }
  function store(state: State) {
    const raw = JSON.stringify(state);
    if (saved && raw !== memory) {
      try { storage!.setItem(storageKey, raw); } catch { saved = false; }
    }
    memory = raw;
  }
  function relevant(list: Alert[], rows: readonly Entry[]) {
    return list.filter(alert => {
      const slot = checkInSlot(alert);
      return !slot || (slot !== readAnswered?.() && !!coach(rows, now()).main);
    });
  }
  function view(state: State): Snapshot {
    const rows = readRows(), all = relevant(alerts(rows, state, now()), rows);
    return {
      active: all.filter((a) => a.until === null),
      snoozed: all.filter((a) => a.until !== null),
      overdue: overdueTasks(rows, now()),
      settings: state.settings,
      permission: permission(),
      saved,
    };
  }
  let snapshot = view(load());
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // One tab at a time claims due reminders and saves that before anything is shown.
  // A crash in between loses at most the system notification. The in-app alert remains.
  async function commit(change: (state: State, rows: readonly Entry[]) => State = (state) => state) {
    let fired: Alert[] = [];
    await lock(() => {
      const rows = readRows();
      const result = collect(rows, load(), now());
      let state = change(result.state, rows);
      // The exact time can change, but a delivered morning or evening remains
      // the same check-in. Keep this claim under the existing cross-tab lock.
      fired = relevant(result.fired, rows).filter(alert => {
        const slot = checkInSlot(alert);
        if (!slot) return true;
        const marker = "check-in:" + slot;
        const current = alerts(rows,state,now()).some(a=>a.key===alert.key);
        if (!current || (!alert.snoozes && Object.hasOwn(state.seen,marker))) {
          state = {...state,items:state.items.filter(item=>item.key!==alert.key)};
          return false;
        }
        state = {...state,seen:{...state.seen,[marker]:alert.at}};
        return true;
      });
      store(state);
      schedule(upcoming(rows, state, now(), now() + MINUTE)[0]?.at);
      const next = view(state);
      if (JSON.stringify(next) !== JSON.stringify(snapshot)) {
        snapshot = next;
        listeners.forEach((listener) => listener());
      }
    });
    for (const message of toMessages(fired, now())) {
      for (const channel of channels) {
        if (await channel.deliver(message).catch(() => false)) break;
      }
    }
  }

  // Also check every minute, because sleep and clock changes delay timers.
  function schedule(next = Infinity) {
    clearTimeout(timer);
    if (running) timer = setTimeout(run, Math.min(MINUTE, Math.max(250, next - now())));
  }
  function run() {
    commit().catch(() => schedule());
  }
  function start() {
    // Wake-ups that recover reminders missed while closed, asleep, offline or in the background.
    const wakeups = ["focus", "pageshow", "online", "visibilitychange", "storage"];
    running = true;
    for (const name of wakeups) events?.addEventListener(name, run);
    run();
    return () => {
      running = false;
      clearTimeout(timer);
      for (const name of wakeups) events?.removeEventListener(name, run);
    };
  }

  return {
    start,
    refresh: () => commit(), // Call after rows change.
    snooze: (key: string, minutes: SnoozeMinutes) => commit((state) => snooze(state, key, minutes, now())),
    dismiss: (key: string) => commit((state) => dismiss(state, key)),
    configure: (settings: Settings) => commit((state, rows) => configure(rows, state, settings, now())),
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
