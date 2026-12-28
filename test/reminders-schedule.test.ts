import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkedSettings, dailyInstant, defaults, overdueTasks, reminders,
} from "../src/reminders/schedule.ts";
import type { Entry } from "../src/plan.ts";

const row: Entry = { id: "a", title: "Draft", revision: 1, plannedAt: null, dueAt: null,
  nextStep: null, done: false, event: false, moves: 0 };
const iso = (ms: number) => new Date(ms).toISOString();
const times = (rows: Entry[], settings = defaults) =>
  reminders(rows, settings, []).map((r) => r.kind + " " + iso(r.at));

test("deadlines remind 24 hours, 1 hour and 15 minutes ahead, then once when overdue", () => {
  assert.deepEqual(times([{ ...row, dueAt: "2027-01-12T17:00:00.000Z" }]), [
    "deadline 2027-01-11T17:00:00.000Z", "deadline 2027-01-12T16:00:00.000Z",
    "deadline 2027-01-12T16:45:00.000Z", "overdue 2027-01-12T17:01:00.000Z",
  ]);
});
test("24 hours means elapsed time across a clock change", () => {
  // Due Sunday 12:00 summer time. 24 hours earlier is Saturday 11:00 winter time.
  assert.equal(times([{ ...row, dueAt: "2027-03-28T09:00:00.000Z" }])[0], "deadline 2027-03-27T09:00:00.000Z");
});
test("planned starts and events use configurable times, with overrides per task", () => {
  const planned = { ...row, plannedAt: "2027-01-12T10:00:00.000Z" };
  assert.deepEqual(times([planned]), ["planned 2027-01-12T10:00:00.000Z"]);
  const settings = { ...defaults, plannedLeads: [10], tasks: { b: { plannedLeads: [30, 0] }, c: { muted: true } } };
  assert.deepEqual(times([{ ...planned, event: true }, { ...planned, id: "b" }, { ...planned, id: "c" }], settings), [
    "planned 2027-01-12T09:30:00.000Z", "planned 2027-01-12T09:50:00.000Z", "planned 2027-01-12T10:00:00.000Z",
  ]);
});
test("finished tasks have no reminders", () => {
  assert.deepEqual(times([{ ...row, done: true, plannedAt: "2027-01-12T10:00:00.000Z", dueAt: "2027-01-12T17:00:00.000Z" }]), []);
});
test("keys ignore edits and timestamp format, but follow the deadline and distinct IDs", () => {
  const keys = (change: Partial<Entry>) =>
    reminders([{ ...row, dueAt: "2027-01-12T17:00:00.000Z", ...change }], defaults, []).map((r) => r.key);
  assert.deepEqual(keys({ title: "Renamed", revision: 9, dueAt: "2027-01-12T17:00:00Z" }), keys({}));
  assert.notDeepEqual(keys({ dueAt: "2027-01-13T17:00:00.000Z" }), keys({}));
  assert.notDeepEqual(keys({ id: "a:1" }), keys({}));
});
test("overdue starts after the deadline and excludes finished tasks", () => {
  const due = { ...row, dueAt: "2027-01-12T17:00:00.000Z" };
  const at = Date.parse(due.dueAt);
  assert.deepEqual(overdueTasks([due], at), []);
  assert.deepEqual(overdueTasks([due, { ...due, id: "b", done: true }, { ...row, id: "c" }], at + 1), [due]);
});
test("check-ins keep their Tallinn wall time in winter and summer", () => {
  assert.equal(iso(dailyInstant("2027-01-12", "08:30")), "2027-01-12T06:30:00.000Z");
  assert.equal(iso(dailyInstant("2027-07-12", "20:30")), "2027-07-12T17:30:00.000Z");
  assert.equal(iso(dailyInstant("2027-03-28", "08:30")), "2027-03-28T05:30:00.000Z");
});
test("a check-in in a skipped or repeated hour still happens exactly once", () => {
  assert.equal(iso(dailyInstant("2027-03-28", "03:30")), "2027-03-28T01:30:00.000Z"); // 04:30 local.
  assert.equal(iso(dailyInstant("2027-10-31", "03:30")), "2027-10-31T00:30:00.000Z"); // The first 03:30.
  assert.throws(() => dailyInstant("2027-02-29", "03:30"), RangeError);
});
test("invalid settings are rejected", () => {
  assert.equal(checkedSettings({ ...defaults, morning: null }).morning, null);
  for (const change of [
    { plannedLeads: [-1] }, { deadlineLeads: [1.5] }, { deadlineLeads: [NaN] }, { morning: "8:30" },
    { evening: "24:00" }, { morning: "21:00" }, { tasks: { a: { plannedLeads: [-5] } } },
  ]) assert.throws(() => checkedSettings({ ...defaults, ...change }), RangeError, JSON.stringify(change));
});
