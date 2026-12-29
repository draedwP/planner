import { test } from "node:test";
import assert from "node:assert/strict";
import type { Message } from "../src/reminders/channel.ts";
import { browserChannel } from "../src/reminders/browser.ts";
import { createReminders, storageKey, type Options } from "../src/reminders/runner.ts";
import { defaults, MINUTE } from "../src/reminders/schedule.ts";
import type { Entry } from "../src/plan.ts";

const due = Date.parse("2027-01-12T17:00:00.000Z");
const row: Entry = { id: "a", title: "Draft", revision: 1, plannedAt: null, dueAt: "2027-01-12T17:00:00.000Z",
  nextStep: null, done: false, event: false, moves: 0 };

function setup() {
  const map = new Map<string, string>();
  const sent: Message[] = [];
  const world = { now: due - 90 * MINUTE, rows: [row] as Entry[] };
  let queue = Promise.resolve();
  const options: Options = {
    readRows: () => world.rows,
    channels: [{ deliver: async (message) => { sent.push(message); return true; } }],
    storage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); } },
    lock: (work) => (queue = queue.then(work)),
    now: () => world.now,
    events: new EventTarget(),
  };
  return { map, sent, world, options };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("two tabs share one delivery and both show the alert", async () => {
  const { sent, world, options } = setup();
  const one = createReminders(options), two = createReminders(options);
  await Promise.all([one.refresh(), two.refresh()]);
  world.now = due - 60 * MINUTE;
  await Promise.all([one.refresh(), two.refresh(), one.refresh()]);
  assert.equal(sent.length, 1);
  assert.equal(one.getSnapshot().active.length, 1);
  assert.equal(two.getSnapshot().active.length, 1);
});
test("alternating tabs never write over each other", async () => {
  const { map, options } = setup();
  const one = createReminders(options), two = createReminders(options);
  await one.configure(defaults);
  const before = map.get(storageKey);
  await two.configure({ ...defaults, plannedLeads: [5] });
  await one.configure(defaults); // Identical to its own last write, but storage has changed since.
  assert.equal(map.get(storageKey), before);
});
test("alerts stay in the app when every channel fails, and a later channel is tried", async () => {
  const { sent, world, options } = setup();
  const broken = { deliver: async () => { throw Error("Offline"); } };
  const app = createReminders({ ...options, channels: [broken, browserChannel, ...options.channels!] });
  const alone = createReminders({ ...setup().options, now: options.now, channels: [broken, browserChannel] });
  await Promise.all([app.refresh(), alone.refresh()]);
  world.now = due - 60 * MINUTE;
  await Promise.all([app.refresh(), alone.refresh()]);
  assert.equal(sent.length, 1);
  assert.equal(alone.getSnapshot().active.length, 1);
});
test("blocked storage falls back to memory without repeating reminders", async () => {
  const { sent, world, options } = setup();
  const fail = () => { throw Error("Blocked"); };
  for (const storage of [null, { getItem: fail, setItem: fail }, { getItem: () => null, setItem: fail }]) {
    sent.length = 0;
    world.now = due - 90 * MINUTE;
    const app = createReminders({ ...options, storage });
    await app.refresh();
    world.now = due - 60 * MINUTE;
    await app.refresh();
    await app.refresh();
    assert.equal(sent.length, 1);
    assert.equal(app.getSnapshot().saved, false);
  }
});
test("reminders missed while closed are recovered on opening and on waking", async () => {
  const { sent, world, options } = setup();
  await createReminders(options).refresh();
  world.now = due - 50 * MINUTE;
  const app = createReminders(options);
  const stop = app.start();
  try {
    await settle();
    assert.equal(sent.length, 1);
    assert.equal(app.getSnapshot().active[0].missed, true);
    world.now = due + 30 * MINUTE;
    options.events!.dispatchEvent(new Event("online"));
    await settle();
    assert.equal(sent.length, 2);
    assert.equal(app.getSnapshot().overdue.length, 1);
  } finally { stop(); }
  world.rows = [{ ...row, id: "b" }];
  options.events!.dispatchEvent(new Event("focus"));
  await settle();
  assert.equal(sent.length, 2); // Stopped.
});
test("a timer delivers on time, including for rows added after starting", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { sent, world, options } = setup();
  world.now = due - 60 * MINUTE - 30_000;
  world.rows = [];
  const app = createReminders(options);
  const stop = app.start();
  await settle();
  world.rows = [row];
  await app.refresh();
  world.now += 29_999;
  t.mock.timers.tick(29_999);
  await settle();
  assert.equal(sent.length, 0);
  world.now += 1;
  t.mock.timers.tick(1);
  await settle();
  assert.equal(sent.length, 1);
  stop();
});
test("subscribers hear about real changes only, and snapshots are stable between them", async () => {
  const { world, options } = setup();
  const app = createReminders(options);
  await app.refresh();
  let calls = 0;
  const leave = app.subscribe(() => calls++);
  const before = app.getSnapshot();
  await app.refresh();
  assert.equal(app.getSnapshot(), before);
  world.now = due - 60 * MINUTE;
  await app.refresh();
  const [alert] = app.getSnapshot().active;
  await app.snooze(alert.key, 10);
  assert.equal(app.getSnapshot().snoozed.length, 1);
  await app.dismiss(alert.key);
  assert.equal(app.getSnapshot().snoozed.length, 0);
  assert.equal(calls, 3);
  leave();
});

test("daily alerts skip empty and already answered periods and share the push tag", async()=>{
  for (const mode of ["empty","answered","open"]) {
    const {world,options,sent} = setup();
    world.now = Date.parse("2027-01-12T06:29:00Z");
    world.rows = mode==="empty" ? [] : [{...row,dueAt:null}];
    const slot = "2027-01-12 Morning";
    let answered = mode==="answered" ? slot : undefined;
    const app = createReminders({...options,readAnswered:()=>answered});
    await app.refresh();
    world.now += MINUTE;
    await app.refresh();
    assert.deepEqual(sent.map(m=>m.tag), mode==="open" ? ["check-in:"+slot] : []);
    assert.equal(app.getSnapshot().active.length,mode==="open"?1:0);
    answered=slot;
    await app.refresh();
    assert.equal(app.getSnapshot().active.length,0);
  }
});

test("dismissed check-ins stay dismissed across rescheduling, reload and reconnect",async()=>{
  const {world,options,sent} = setup();
  world.rows = [{...row,dueAt:null}];
  world.now = Date.parse("2027-01-12T06:29:00Z");
  const app = createReminders(options);
  await app.refresh();
  world.now += MINUTE;
  await app.refresh();
  await app.dismiss(app.getSnapshot().active[0].key);
  await app.configure({...defaults,morning:"09:00"});
  world.now += 31*MINUTE;
  const next = createReminders(options);
  await Promise.all([app.refresh(),next.refresh()]);
  assert.equal(next.getSnapshot().active.length,0);
  assert.deepEqual(sent.map(s=>s.tag),["check-in:2027-01-12 Morning"]);
});

test("an edit at the old alert time defers delivery and still allows intentional snooze",async()=>{
  const {world,options,sent} = setup();
  world.rows = [{...row,dueAt:null}];
  world.now = Date.parse("2027-01-12T06:29:00Z");
  const app = createReminders(options);
  await app.refresh();
  world.now += MINUTE;
  await app.configure({...defaults,morning:"09:00"});
  assert.equal(sent.length,0);
  world.now += 30*MINUTE;
  await app.refresh();
  await app.snooze(app.getSnapshot().active[0].key,10);
  world.now += 10*MINUTE;
  await createReminders(options).refresh();
  assert.deepEqual(sent.map(s=>s.tag),["check-in:2027-01-12 Morning","check-in:2027-01-12 Morning#1"]);
});
