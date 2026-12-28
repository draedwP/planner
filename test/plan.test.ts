import test from "node:test";
import assert from "node:assert/strict";
import { save, todayPlan } from "../src/plan.ts";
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
