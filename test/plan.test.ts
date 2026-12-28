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
  assert.deepEqual(todayPlan(rows, "2026-12-28"), {
    deadline: task,
    picks: [],
  });
  assert.deepEqual(todayPlan(rows, "2026-12-29").picks, [task]);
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
