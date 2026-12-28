import { test } from "node:test";
import assert from "node:assert/strict";
import { acknowledge, coach, isPostponed, type Plan } from "../src/coach/coach.ts";
import { answer } from "../src/daily.ts";
import { save, type Entry } from "../src/plan.ts";
import { repeat } from "../src/repeat.ts";

// Tuesday 12 January 2027, 10:00 in Tallinn.
const now = Date.parse("2027-01-12T08:00:00.000Z");
const HOUR = 3_600_000;
const at = (hours: number) => new Date(now + hours * HOUR).toISOString();
const task = (id: string, change: Partial<Entry> = {}): Entry => ({
  id, title: "Task " + id, nextStep: null, revision: 1, plannedAt: null, dueAt: null,
  done: false, moves: 0, event: false, ...change,
});
const list = ({ main, extras }: Plan) => (main ? [main, ...extras] : []);
const ids = (rows: Entry[], time = now) => list(coach(rows, time)).map((s) => s.task.id);

test("reasons are ranked and explained", () => {
  const cases: [Entry, string, string][] = [
    [task("a", { dueAt: at(24) }), "due-soon", "Due tomorrow at 10:00."],
    [task("b", { plannedAt: at(1) }), "planned-now", "Planned for today at 11:00."],
    [task("c", { dueAt: at(-15) }), "overdue", "The deadline was yesterday at 19:00."],
    [task("d", { dueAt: at(72) }), "approaching", "Due 15 Jan at 10:00."],
    [task("e", { plannedAt: at(-48) }), "carried-over", "Planned earlier and still open."],
    [task("f", { plannedAt: at(10) }), "planned-later", "Planned for today at 20:00."],
    [task("g", { dueAt: at(24 * 365) }), "open", "Due 12 Jan 2028 at 10:00."],
    [task("h"), "open", "Open, with no date set."],
  ];
  cases.forEach(([row, reason, why], i) => {
    const { main } = coach([row], now);
    assert.deepEqual([main?.reason, main?.why], [reason, why]);
    if (i) assert.equal(coach([row, cases[i - 1][0]], now).main?.task.id, cases[i - 1][0].id);
  });
});
test("an approaching deadline leads the day", () => {
  assert.deepEqual(ids([task("today", { plannedAt: at(0) }), task("due", { dueAt: at(23) })]), ["due", "today"]);
});
test("work planned for another day stays there, unless it would start after its deadline", () => {
  assert.deepEqual(ids([task("a", { plannedAt: at(20), dueAt: at(23) })]), []);
  const { main } = coach([task("a", { plannedAt: at(24), dueAt: at(20) })], now);
  assert.equal(main?.why, "Due tomorrow at 06:00, before its planned start.");
  assert.deepEqual(ids([task("a", { plannedAt: at(72), dueAt: at(60) })]), []); // Not close yet.
});
test("finishing today's occurrence does not bring tomorrow's forward", () => {
  const first = task("s", { revision: 0, plannedAt: at(-1), dueAt: at(1) });
  const [today, ...later] = repeat([], first, 1, 5);
  assert.deepEqual(ids([today, ...later]), ["s"]);
  assert.deepEqual(ids([{ ...today, done: true }, ...later], now + 2 * HOUR), []);
});
test("at most three tasks, never events, finished work or work planned for another day", () => {
  assert.equal(ids(["a", "b", "c", "d", "e"].map((id) => task(id))).length, 3);
  assert.deepEqual(coach([
    task("event", { event: true, plannedAt: at(0) }), task("done", { done: true, dueAt: at(2) }),
    task("tomorrow", { plannedAt: at(24), dueAt: at(60) }),
  ], now), { main: null, extras: [] });
  assert.deepEqual(coach([], now), { main: null, extras: [] });
});
test("a backlog cannot crowd out today, but fills an empty day", () => {
  const backlog = [task("old1", { dueAt: at(-100) }), task("old2", { dueAt: at(-50) }), task("old3", { plannedAt: at(-72) })];
  assert.deepEqual(ids([...backlog, task("evening", { plannedAt: at(10) }), task("free")]), ["old2", "evening", "free"]);
  assert.deepEqual(ids(backlog), ["old2", "old1", "old3"]);
  assert.deepEqual(ids([task("a", { plannedAt: at(-72) }), task("b", { plannedAt: at(-24) })]), ["b", "a"]);
});
test("only the latest missed occurrence of a series is suggested, unless an older one is due", () => {
  const first = task("s", { revision: 0, plannedAt: "2027-01-09T07:00:00.000Z" });
  const rows = repeat([], first, 1, 7);
  assert.deepEqual(ids(rows), ["s:3"]);
  assert.deepEqual(ids(rows.map((r) => r.id === "s:3" ? { ...r, done: true } : r)), ["s:2"]);
  assert.deepEqual(ids(rows.map((r) => r.id === "s:1" ? { ...r, dueAt: at(2) } : r)), ["s:1", "s:3"]);
});
test("two postponements lead to a smaller step and a five-minute start", () => {
  let [row] = save([], task("a", { revision: 0, plannedAt: at(-30) }));
  for (const [hours, postponed] of [[-20, false], [-10, true]] as const) {
    [row] = save([row], { ...row, plannedAt: at(hours) });
    assert.equal(isPostponed(row), postponed);
    const { main } = coach([row], now);
    assert.deepEqual([main?.smaller, main?.minutes], [postponed, postponed ? 5 : 25]);
  }
  assert.equal(coach([row], now).main?.step, "Open what you need for “Task a” and write down one small step.");
  assert.equal(coach([{ ...row, nextStep: " Read page 1 " }], now).main?.step,
    "Do just the first two minutes of “Read page 1”.");
  assert.equal(coach([{ ...row, nextStep: "Read page 1", moves: 1 }], now).main?.step, "Read page 1");
});
test("low motivation shortens the start without changing the choice", () => {
  const rows = [task("a", { dueAt: at(5) }), task("b", { plannedAt: at(0) }), task("c")];
  const normal = list(coach(rows, now)), low = list(coach(rows, now, "low"));
  assert.deepEqual(low.map((s) => s.task.id), normal.map((s) => s.task.id));
  assert.deepEqual(normal.map((s) => s.minutes), [25, 25, 25]);
  assert.deepEqual(low.map((s) => s.minutes), [5, 5, 5]);
});
test("the answer does not depend on row order, and nothing is modified", () => {
  const rows = [
    task("b", { dueAt: at(5) }), task("a", { dueAt: at(5) }), task("z", { nextStep: "Open notes" }),
    task("c"), task("d", { plannedAt: at(-30), moves: 3 }),
  ];
  const before = JSON.stringify(rows);
  rows.forEach((row) => Object.freeze(row));
  Object.freeze(rows);
  const plan = coach(rows, now, "low");
  assert.deepEqual(coach([...rows].reverse(), now, "low"), plan);
  assert.deepEqual(ids([...rows]), ["a", "b", "d"]);
  assert.deepEqual(ids([rows[3], rows[2]]), ["z", "c"]);
  assert.ok(list(plan).every((s) => rows.includes(s.task)));
  assert.equal(JSON.stringify(rows), before);
});
test("today follows Tallinn time across midnight and clock changes", () => {
  const planned = task("a", { plannedAt: "2027-01-12T22:30:00.000Z" }); // 00:30 on 13 January.
  assert.deepEqual(ids([planned], Date.parse("2027-01-12T21:59:00Z")), []);
  assert.deepEqual(ids([planned], Date.parse("2027-01-12T22:00:00Z")), ["a"]);
  const { main } = coach([task("b", { plannedAt: "2027-03-28T01:00:00.000Z" })], Date.parse("2027-03-28T00:30:00Z"));
  assert.equal(main?.why, "Planned for today at 04:00.");
});
test("partial progress is recognized and the task stays open", () => {
  const row = task("a", { nextStep: "Outline", dueAt: at(48), plannedAt: at(0) });
  const base = { id: "a", expectedRevision: 1 };
  const [progress] = answer([row], { ...base, kind: "progress", nextStep: "Write intro" });
  assert.equal(acknowledge(row, progress), "Progress saved. Next: “Write intro”. The task stays open.");
  assert.equal(progress.done, false);
  assert.equal(coach([progress], now).main?.step, "Write intro");
  const [moved] = answer([row], { ...base, kind: "reschedule", plannedAt: at(3) });
  assert.equal(acknowledge(row, moved), "New start saved. The deadline is unchanged.");
  assert.equal(acknowledge(row, { ...moved, dueAt: at(50) }), "New start saved.");
  const [done] = answer([row], { ...base, kind: "complete" });
  assert.equal(acknowledge(row, done), "“Task a” is finished.");
  assert.equal(acknowledge(row, row), null);
  assert.equal(acknowledge(row, task("b", { nextStep: "Other" })), null);
});
test("messages carry no guilt, pressure or game elements", () => {
  const rows = [-500, -48, -1, 1, 30, 60, 900].flatMap((hours) => [
    task("d" + hours, { dueAt: at(hours), moves: 9 }), task("p" + hours, { plannedAt: at(hours), moves: 9, nextStep: "Read" }),
  ]).concat(task("x", { moves: 9 }));
  const text = rows.flatMap((row) => (["low", "normal"] as const).flatMap((motivation) =>
    list(coach([row], now, motivation)).flatMap((s) => [s.why, s.step, s.start]))).join(" ");
  assert.match(text, /five minutes/);
  assert.doesNotMatch(text, /!|overdue|late\b|fail|missed|again|postpone|behind|should|must|lazy|streak|point|score|level|badge/i);
});
