import { test } from "node:test";
import assert from "node:assert/strict";
import { applySteps, isApplied, listTasks, propose, reverse } from "../src/commands.ts";
import type { Entry } from "../src/plan.ts";
import { defaults, reminders } from "../src/reminders/schedule.ts";
import { checked } from "../src/sync.ts";

// Wednesday 30 December 2026, 12:00 in Tallinn.
const now = Date.parse("2026-12-30T10:00:00.000Z");
const row = (id: string, changes = {}): Entry => ({ id, title: "Task " + id, nextStep: null, revision: 1,
  plannedAt: null, dueAt: null, done: false, moves: 0, event: false, ...changes });
const at = { id: "a", expectedRevision: 1 };
const run = (rows: Entry[], action: object) => {
  const { summary, steps } = propose(rows, action, now, "new");
  return { summary, steps, rows: checked(JSON.parse(JSON.stringify(applySteps(rows, steps)))) };
};

test("a thought becomes one complete task in Tallinn time", () => {
  const { rows, summary } = run([row("b")], { kind: "add", title: "Позвонить стоматологу", nextStep: "Найти номер",
    estimateMinutes: 10, area: "Дом", plannedAt: "2026-12-31 09:00", dueAt: "2027-06-01 18:00" });
  assert.equal(rows.length, 2);
  assert.deepEqual({ ...rows[1] }, { ...row("new"), title: "Позвонить стоматологу", nextStep: "Найти номер", estimateMinutes: 10,
    area: "Дом", plannedAt: "2026-12-31T07:00:00.000Z", dueAt: "2027-06-01T15:00:00.000Z" });
  assert.match(summary, /Add task “Позвонить стоматологу” · next step “Найти номер” · Дом · 10 min · starts Thu, 31 Dec 2026 09:00 · deadline Tue, 1 Jun 2027 18:00/);
});
test("calendar categories are preserved for chat-created tasks", () => {
  const { rows } = run([], { kind: "add", title: "Exam", category: "university" });
  assert.equal(rows[0].category, "university");
  assert.equal(listTasks(rows, "all", "", now).tasks[0].category, "university");
  assert.throws(() => propose([], { kind: "add", title: "Broken", category: "other" }, now, "bad"));
});
test("a weekly task creates separate occurrences and names the last one", () => {
  const { rows, summary } = run([], { kind: "add", title: "Проверить бюджет", plannedAt: "2027-03-22 10:00", repeat: { every: "week", count: 3 } });
  assert.deepEqual(rows.map(r => [r.id, r.plannedAt]), [["new", "2027-03-22T08:00:00.000Z"],
    ["new:1", "2027-03-29T07:00:00.000Z"], ["new:2", "2027-04-05T07:00:00.000Z"]]);
  assert.match(summary, /repeats every week, 3 times, last Mon, 5 Apr 2027 10:00/);
});
test("partial progress stays open and moving work keeps the deadline", () => {
  const task = row("a", { plannedAt: "2026-12-30T12:00:00.000Z", dueAt: "2027-01-08T15:00:00.000Z" });
  const progress = run([task], { kind: "progress", ...at, nextStep: "Проверить таблицы" }).rows[0];
  assert.deepEqual(progress, { ...task, revision: 2, nextStep: "Проверить таблицы" });
  const moved = run([task], { kind: "reschedule", ...at, plannedAt: "2027-01-04 09:00" });
  assert.deepEqual(moved.rows[0], { ...task, revision: 2, moves: 1, plannedAt: "2027-01-04T07:00:00.000Z" });
  assert.match(moved.summary, /deadline stays Fri, 8 Jan 2027 17:00/);
  const first = run([task], { kind: "break-down", ...at, steps: ["Open the file", "Write one line"] });
  assert.equal(first.rows[0].nextStep, "Open the file");
  assert.match(first.summary, /Only the first step is saved/);
  assert.equal(run([task], { kind: "set-deadline", ...at, dueAt: null }).rows[0].dueAt, null);
  assert.equal(run([task], { kind: "complete", ...at }).rows[0].done, true);
});
test("changing one occurrence leaves its series alone, and a series deletion keeps the past", () => {
  const rows = run([], { kind: "add", title: "Water", plannedAt: "2027-01-01 09:00", repeat: { every: "day", count: 5 } }).rows
    .map(r => r.id === "new:1" ? { ...r, done: true, revision: 2 } : r);
  const done = run(rows, { kind: "complete", id: "new:2", expectedRevision: 1 });
  assert.match(done.summary, /only this occurrence/);
  assert.equal(done.steps.length, 1);
  const cut = run(rows, { kind: "delete-series", id: "new:2", expectedRevision: 1 });
  assert.deepEqual(cut.rows.filter(r => !r.deleted).map(r => r.id), ["new", "new:1"]);
  assert.match(cut.summary, /Delete 3 open occurrences of “Water” · from Sun, 3 Jan 2027 09:00 to Tue, 5 Jan 2027 09:00/);
});
test("own reminder times replace the usual ones for that task only", () => {
  const due = "2027-01-08T15:00:00.000Z";
  const { rows, summary } = run([row("a", { dueAt: due }), row("b", { dueAt: due })], { kind: "set-reminder", ...at, remindBefore: [30, 120] });
  assert.match(summary, /Reminds 2 h before, 30 min before the deadline Fri, 8 Jan 2027 17:00/);
  const leads = (id: string) => reminders(rows, defaults, []).filter(r => r.taskId === id && r.kind === "deadline").map(r => (r.target - r.at) / 60000);
  assert.deepEqual(leads("a"), [120, 30]);
  assert.deepEqual(leads("b"), [1440, 60, 15]);
  const start = run([row("a", { plannedAt: due })], { kind: "set-reminder", ...at, remindBefore: [10] }).rows;
  assert.deepEqual(reminders(start, defaults, []).map(r => [r.kind, (r.target - r.at) / 60000]), [["planned", 10]]);
  const back = run(rows, { kind: "set-reminder", id: "a", expectedRevision: 2, remindBefore: null }).rows[0];
  assert.equal(back.remindBefore, undefined);
  for (const bad of [[-1], [1, 1], [0.5], ["5"], [1, 2, 3, 4, 5, 6], "10"])
    assert.throws(() => propose([row("a", { dueAt: due })], { kind: "set-reminder", ...at, remindBefore: bad }, now, "new"));
});
test("wrong, stale and out-of-scope requests are refused", () => {
  const rows = [row("a"), row("done", { done: true }), row("e", { event: true, plannedAt: "2026-12-30T12:00:00.000Z" })];
  for (const bad of [null, {}, { kind: "constructor" }, { kind: "drop" }, { kind: "complete" }, { kind: "complete", ...at, expectedRevision: 2 },
    { kind: "complete", id: "x", expectedRevision: 1 }, { kind: "complete", id: "done", expectedRevision: 1 },
    { kind: "delete", id: "e", expectedRevision: 1 }, { kind: "edit", ...at }, { kind: "edit", ...at, title: "Task a" },
    { kind: "edit", ...at, done: true }, { kind: "progress", ...at, nextStep: " " }, { kind: "delete-series", ...at },
    { kind: "reschedule", ...at, plannedAt: "tomorrow" }, { kind: "reschedule", ...at, plannedAt: "2027-02-29 09:00" },
    { kind: "reschedule", ...at, plannedAt: "2027-03-28 03:30" }, { kind: "reschedule", ...at, plannedAt: "2027-10-31 03:30" },
    { kind: "add", title: "x\ny" }, { kind: "add", title: "x", id: "a" }, { kind: "add", title: "x", repeat: { every: "day", count: 3 } },
    { kind: "add", title: "x", plannedAt: "2027-01-01 09:00", repeat: { every: "month", count: 3 } },
    { kind: "add", title: "x", plannedAt: "2027-01-01 09:00", repeat: { every: "day", count: 53 } },
    { kind: "add", title: "x", estimateMinutes: 0 }])
    assert.throws(() => propose(rows, bad, now, "new"), Error, JSON.stringify(bad));
});
test("doubtful but valid requests carry a visible note", () => {
  assert.match(run([row("a")], { kind: "add", title: "task A", plannedAt: "2026-12-29 09:00", dueAt: "2026-12-28 09:00" }).summary,
    /already exists.*start is in the past.*deadline is in the past.*start is after the deadline/);
});
test("an edit made after the preview stops the save, and unrelated edits do not", () => {
  const rows = [row("a"), row("b")];
  const { steps } = propose(rows, { kind: "delete", ...at }, now, "new");
  assert.throws(() => applySteps([row("a", { revision: 2 }), row("b")], steps), /changed after the preview/);
  const other = row("b", { revision: 2, title: "Edited" });
  const saved = applySteps([row("a"), other], steps);
  assert.ok(isApplied(saved, steps));
  assert.deepEqual(saved[1], other);
});
test("undo returns the exact content once and removes an added task", () => {
  const task = row("a", { title: "TV", area: "Home", dueAt: "2027-01-08T15:00:00.000Z" });
  const gone = propose([task], { kind: "delete", ...at }, now, "new").steps;
  const deleted = applySteps([task], gone);
  assert.doesNotMatch(JSON.stringify(deleted), /TV|Home/);
  const back = applySteps(deleted, reverse(gone));
  assert.deepEqual(back, [{ ...task, revision: 3 }]);
  assert.throws(() => applySteps(back, reverse(gone)));
  const added = propose([], { kind: "add", title: "Oops" }, now, "new").steps;
  const undone = applySteps(applySteps([], added), reverse(added));
  assert.equal(undone[0].deleted, true);
  checked(undone);
});
test("lists use Tallinn time, mark the main task and never include deleted rows", () => {
  const rows = [row("late", { title: "Отчёт", dueAt: "2026-12-29T10:00:00.000Z" }),
    row("today", { plannedAt: "2026-12-30T22:30:00.000Z" }), row("soon", { plannedAt: "2026-12-30T10:30:00.000Z" }),
    row("later", { dueAt: "2027-01-05T10:00:00.000Z" }), row("x", { done: true }), row("free"),
    ...applySteps([row("gone")], propose([row("gone")], { kind: "delete", id: "gone", expectedRevision: 1 }, now, "n").steps)];
  const ids = (filter: Parameters<typeof listTasks>[1], query = "") => listTasks(rows, filter, query, now).tasks.map(t => t.id);
  assert.equal(listTasks(rows, "today", "", now).now, "2026-12-30 12:00 Wed");
  assert.deepEqual(ids("overdue"), ["late"]);
  assert.deepEqual(ids("completed"), ["x"]);
  assert.equal(ids("today").includes("today"), false); // 00:30 on 31 December in Tallinn.
  assert.equal(listTasks(rows, "today", "", now).tasks[0].mainTask, true);
  assert.deepEqual(ids("upcoming").sort(), ["later", "soon", "today"]);
  assert.deepEqual(ids("all", "отчет"), ["late"]);
  assert.equal(ids("all").length, 5);
  assert.equal(listTasks(Array.from({ length: 61 }, (_, i) => row("n" + i)), "all", "", now).tasks.length, 60);
  const completed = Array.from({ length: 61 }, (_, i) => row("done" + i, { done: true,
    plannedAt: new Date(now + (i + 1) * 86_400_000).toISOString() }));
  const recent = listTasks(completed, "completed", "", now).tasks;
  assert.equal(recent[0].id, "done60");
  assert.equal(recent.some(task => task.id === "done0"), false);
});
