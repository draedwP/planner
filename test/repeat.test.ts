import { test } from "node:test";
import assert from "node:assert/strict";
import { repeat } from "../src/repeat.ts";
import { save } from "../src/plan.ts";

const first = {
  id: "sample", title: "Practice", revision: 0, done: false, event: false,
  moves: 0, nextStep: null, plannedAt: "2027-03-27T08:00:00.000Z",
  dueAt: "2027-03-27T09:00:00.000Z",
};
test("daily start and deadline follow Tallinn DST and edits stay independent", () => {
  const rows = repeat([], first, 1, 3);
  assert.equal(rows[1].plannedAt, "2027-03-28T07:00:00.000Z");
  assert.equal(rows[1].dueAt, "2027-03-28T08:00:00.000Z");
  const changed = save(rows, { ...rows[1], done: true });
  assert.deepEqual(changed.map(t => t.done), [false, true, false]);
  assert.throws(() => repeat(changed, first, 1, 3));
});
test("weekly occurrences keep distinct IDs and optional deadlines", () => {
  const rows = repeat([], { ...first, dueAt: null }, 7, 4);
  assert.equal(new Set(rows.map(t => t.id)).size, 4);
  assert.equal(rows[1].plannedAt, "2027-04-03T07:00:00.000Z");
  assert.equal(rows[1].dueAt, null);
});
test("reject incomplete, excessive or impossible series atomically", () => {
  const rows = [first];
  const other = { ...first, id: "other" };
  assert.throws(() => repeat(rows, { ...other, plannedAt: null }, 1, 4));
  assert.throws(() => repeat(rows, other, 1, 53));
  assert.throws(() => repeat(rows, { ...other, plannedAt: "2027-03-27T01:30:00Z" }, 1, 3), /2027-03-28/);
  assert.deepEqual(rows, [first]);
});

test("identify the affected field and date for both Tallinn clock changes", () => {
  for (const [day, hour, transition] of [["2027-03-27","01","2027-03-28"],["2027-10-30","00","2027-10-31"]]) {
    const plan = day+"T06:00:00.000Z";
    const bad = day+"T"+hour+":30:00.000Z";
    assert.throws(()=>repeat([], {...first,plannedAt:plan,dueAt:bad},1,2),new RegExp("Deadline.*03:30.*"+transition));
    assert.throws(()=>repeat([], {...first,plannedAt:bad,dueAt:null},1,2),new RegExp("Planned start.*03:30.*"+transition));
  }
});
