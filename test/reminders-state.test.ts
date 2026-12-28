import { test } from "node:test";
import assert from "node:assert/strict";
import { describe as text, toMessages } from "../src/reminders/channel.ts";
import { DAY, defaults, MINUTE } from "../src/reminders/schedule.ts";
import {
  alerts, collect, configure, dismiss, initialState, parseState, snooze, upcoming, type State,
} from "../src/reminders/state.ts";
import type { Entry } from "../src/plan.ts";

const at = Date.parse;
const due = at("2027-01-12T17:00:00.000Z");
const row: Entry = { id: "a", title: "Draft", revision: 1, plannedAt: null, dueAt: "2027-01-12T17:00:00.000Z",
  nextStep: null, done: false, event: false, moves: 0 };
const quiet = { ...defaults, morning: null, evening: null };
const start: State = { ...initialState(at("2027-01-10T10:00:00Z")), settings: quiet };
const kinds = (list: readonly { kind: string }[]) => list.map((a) => a.kind);

test("each reminder is delivered once, on time, and survives a reload", () => {
  let state = start;
  const log: string[] = [];
  for (let now = due - 2 * DAY; now <= due + DAY; now += 5 * MINUTE) {
    const result = collect([row], state, now);
    log.push(...result.fired.map((a) => a.kind + " " + (now - due) / MINUTE));
    state = parseState(JSON.stringify(result.state), now);
    assert.deepEqual(collect([row], state, now).fired, []);
  }
  assert.deepEqual(log, ["deadline -1440", "deadline -60", "deadline -15", "overdue 5"]);
});
test("after an absence only the most useful reminder per task is recovered", () => {
  const rows = [row, { ...row, id: "b", dueAt: "2027-01-12T18:00:00.000Z" }];
  const { state, fired } = collect(rows, start, due + 10 * MINUTE);
  assert.deepEqual(fired.map((a) => [a.taskId, a.kind, a.missed]), [["b", "deadline", true], ["a", "overdue", true]]);
  assert.equal(text(fired[0], due + 10 * MINUTE), "Due in 50 min · 20:00");
  assert.deepEqual(collect(rows, state, due + 11 * MINUTE).fired, []);
});
test("first use, long absences and damaged state do not replay old reminders", () => {
  assert.deepEqual(collect([row], { ...start, since: due + DAY }, due + 2 * DAY).fired, []);
  assert.deepEqual(collect([row], start, due + 8 * DAY).fired, []);
  for (const raw of ["{", "null", '{"settings":{}}', JSON.stringify({ ...start, items: [{ key: 1 }] })])
    assert.deepEqual(parseState(raw, due), initialState(due));
});
test("missed check-ins are recovered only while their period lasts", () => {
  const state = initialState(at("2027-01-10T10:00:00Z"));
  const on = (time: string) => kinds(collect([], state, at(time)).fired);
  assert.deepEqual(on("2027-01-12T06:29:00Z"), []);
  assert.deepEqual(on("2027-01-12T09:00:00Z"), ["morning"]);
  assert.deepEqual(on("2027-01-12T19:00:00Z"), ["evening"]);
  assert.deepEqual(on("2027-01-12T22:01:00Z"), []); // After midnight in Tallinn.
});
test("check-ins fire once per day through both clock changes, even inside the changed hour", () => {
  for (const first of ["2027-03-26T22:00:00Z", "2027-10-29T21:00:00Z"]) {
    let state: State = { ...initialState(at(first)), settings: { ...defaults, morning: "03:30" } };
    const log = [];
    for (let now = at(first); now < at(first) + 3 * DAY - 2 * 60 * MINUTE; now += 10 * MINUTE) {
      const result = collect([], state, now);
      state = result.state;
      log.push(...kinds(result.fired));
    }
    assert.deepEqual(log, ["morning", "evening", "morning", "evening", "morning", "evening"]);
  }
});
test("snooze hides an alert, then delivers it once more with a new tag", () => {
  const planned = { ...row, dueAt: null, plannedAt: "2027-01-12T10:00:00.000Z" };
  const now = at(planned.plannedAt);
  const first = collect([planned], start, now);
  const key = first.fired[0].key;
  for (const minutes of [10, 30, 60] as const) {
    const state = snooze(first.state, key, minutes, now);
    assert.equal(alerts([planned], state, now)[0].until, now + minutes * MINUTE);
    assert.deepEqual(collect([planned], state, now + minutes * MINUTE - 1).fired, []);
    const again = collect([planned], state, now + minutes * MINUTE);
    assert.equal(again.fired.length, 1);
    assert.notEqual(toMessages(again.fired, now)[0].tag, toMessages(first.fired, now)[0].tag);
    assert.deepEqual(collect([planned], again.state, now + 2 * 60 * MINUTE).fired, []);
  }
  // @ts-expect-error Only the three offered durations are allowed.
  assert.throws(() => snooze(first.state, key, 5, now), RangeError);
  const twice = snooze(snooze(first.state, key, 10, now), key, 60, now);
  assert.equal(twice.items[0].until, now + 10 * MINUTE); // A double click cannot extend it.
});
test("a newer deadline reminder replaces a snoozed older one", () => {
  const hour = collect([row], start, due - 60 * MINUTE);
  const state = snooze(hour.state, hour.fired[0].key, 60, due - 60 * MINUTE);
  const quarter = collect([row], state, due - 15 * MINUTE);
  assert.equal(quarter.fired.length, 1);
  assert.equal(quarter.state.items.length, 1);
  assert.deepEqual(kinds(collect([row], quarter.state, due).fired), []);
});
test("finishing or moving a task cancels its alerts and snoozes, and the row is untouched", () => {
  const frozen = Object.freeze({ ...row });
  const { state, fired } = collect([frozen], start, due - 60 * MINUTE);
  const snoozed = snooze(state, fired[0].key, 10, due - 60 * MINUTE);
  const later = due - 50 * MINUTE;
  for (const change of [{ done: true }, { dueAt: "2027-01-20T17:00:00.000Z" }]) {
    assert.deepEqual(alerts([{ ...row, ...change }], snoozed, later), []);
    assert.deepEqual(collect([{ ...row, ...change }], snoozed, later).fired, []);
  }
});
test("a tab with outdated rows cannot discard another tab's alert", () => {
  const { state } = collect([row], start, due - 60 * MINUTE);
  const other = collect([], state, due - 59 * MINUTE).state;
  assert.equal(alerts([row], other, due - 59 * MINUTE).length, 1);
});
test("dismissed alerts stay away", () => {
  const { state, fired } = collect([row], start, due - 60 * MINUTE);
  const next = dismiss(state, fired[0].key);
  assert.deepEqual(alerts([row], next, due), []);
  assert.deepEqual(collect([row], next, due - 59 * MINUTE).fired, []);
});
test("changing settings does not deliver times that already passed", () => {
  const now = due - 90 * MINUTE;
  const { state } = collect([row], start, now);
  const next = configure([row], state, { ...quiet, deadlineLeads: [120, 30] }, now);
  assert.deepEqual(collect([row], next, now).fired, []);
  assert.equal(collect([row], next, due - 30 * MINUTE).fired.length, 1);
  assert.throws(() => configure([row], state, { ...quiet, morning: "bad" }, now), RangeError);
});
test("a clock that was set ahead does not silence later reminders", () => {
  const state = { ...start, since: due + 365 * DAY };
  const { state: fixed } = collect([row], state, due - 2 * DAY);
  assert.equal(collect([row], fixed, due - DAY).fired.length, 1);
});
test("upcoming lists future deliveries and snoozes for a push scheduler", () => {
  const now = due - 60 * MINUTE;
  const { state, fired } = collect([row], start, now);
  const list = upcoming([row], snooze(state, fired[0].key, 10, now), now, due + DAY);
  assert.deepEqual(list.map((r) => (r.at - due) / MINUTE), [-50, -15, 1]);
});
test("messages are plain data, and a large backlog becomes one summary", () => {
  const rows = ["a", "b", "c", "d"].map((id) => ({ ...row, id }));
  const { fired } = collect(rows, start, due + DAY);
  assert.equal(fired.length, 4);
  const messages = toMessages(fired, due + DAY);
  assert.equal(messages.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), messages);
  assert.equal(toMessages(fired.slice(0, 1), due + DAY)[0].body, "Overdue since 2027-01-12 19:00");
});
