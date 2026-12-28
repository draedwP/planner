import test from "node:test";
import assert from "node:assert/strict";
import { save, todayPlan } from "../src/plan.ts";
import { repeat } from "../src/repeat.ts";
const task = {
  id: "a",
  title: "Draft",
  revision: 0,
  plannedAt: "2026-12-28T22:00:00Z",
  dueAt: "2026-12-30T12:00:00Z",
  nextStep: null,
  done: false,
  event: false,
  moves: 0,
};
test("Tallinn midnight, fixed events and future deadlines", () => {
  const rows = [task, { ...task, id: "b", event: true }];
  assert.deepEqual(todayPlan(rows, "2026-12-28", 0), {
    deadline: task,
    overdue: [],
    picks: [],
  });
  assert.deepEqual(todayPlan(rows, "2026-12-29", 0).picks, [task]);
});
test("repeat postponement and stale edits", () => {
  const first = save([], task);
  assert.throws(() => save(first, task));
  const next = save(first, { ...first[0], plannedAt: "2026-12-29T10:00:00Z" });
  const result = save(next, {
    ...next[0],
    plannedAt: "2026-12-29T11:00:00Z",
  })[0];
  assert.equal(result.moves, 2);
  assert.equal(result.dueAt, task.dueAt);
  assert.equal(result.done, false);
});
test("an overdue task cannot hide the next deadline", () => {
  const later = { ...task, id: "next", dueAt: "2026-12-30T14:00:00Z" };
  assert.equal(
    todayPlan([task, later], "2026-12-30", Date.parse("2026-12-30T13:00:00Z"))
      .deadline,
    later,
  );
});
test("tasks planned for today come before unplanned tasks", () => {
  const plain = ["u1", "u2", "u3"].map((id) => ({ ...task, id, plannedAt: null }));
  const planned = { ...task, id: "planned", plannedAt: "2026-12-30T07:00:00Z" };
  const { picks } = todayPlan([...plain, planned], "2026-12-30", 0);
  assert.deepEqual(picks.map((t) => t.id), ["planned", "u1", "u2"]);
});
test("only the latest missed occurrence of a series is suggested today", () => {
  // Daily at 09:00 Tallinn time from 1 to 7 January.
  const rows = repeat([], { ...task, plannedAt: "2027-01-01T07:00:00.000Z", dueAt: null }, 1, 7);
  const other = { ...task, id: "other", plannedAt: "2027-01-04T10:00:00.000Z" };
  const picks = (day: string, list = rows) => todayPlan([...list, other], day, 0).picks.map((t) => t.id);
  assert.deepEqual(picks("2027-01-04"), ["a:3", "other"]);
  // With today's occurrence finished, the latest missed one is offered.
  const finished = rows.map((t) => (t.id === "a:3" ? { ...t, done: true } : t));
  assert.deepEqual(picks("2027-01-04", finished), ["a:2", "other"]);
  // An older occurrence moved to today is no longer missed.
  const moved = rows.map((t) => (t.id === "a" ? { ...t, plannedAt: "2027-01-04T06:00:00.000Z" } : t));
  assert.deepEqual(picks("2027-01-04", moved), ["a", "a:3", "other"]);
  assert.equal(rows.filter((t) => !t.done).length, 7);
});
test("separate missed tasks and conflict copies are all kept", () => {
  const rows = ["a", "b", "a:conflict:2:x1:22"].map((id) => ({ ...task, id }));
  assert.equal(todayPlan(rows, "2027-01-04", 0).picks.length, 3);
});
