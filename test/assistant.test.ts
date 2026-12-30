import test from "node:test";
import assert from "node:assert/strict";
import { applyAssistantAction, parseAssistantCommand } from "../src/assistant.ts";
import type { Entry } from "../src/plan.ts";

const task = (id: string, title: string, change: Partial<Entry> = {}): Entry => ({
  id, title, nextStep: null, revision: 1, plannedAt: null, dueAt: null, done: false, moves: 0, event: false, ...change,
});

test("plain note becomes an add preview", () => {
  const preview = parseAssistantCommand("I need to prepare thesis slides", []);
  assert.equal(preview.action.kind, "add");
  assert.equal(preview.summary, "Create task “Prepare thesis slides”.");
  assert.equal(preview.requiresConfirmation, true);
});
test("complete resolves one task by title", () => {
  const preview = parseAssistantCommand("mark prepare slides done", [task("a", "Prepare slides")]);
  assert.deepEqual(preview.action, { kind: "complete", id: "a", expectedRevision: 1 });
  assert.equal(preview.destructive, false);
});
test("delete is always destructive and requires confirmation", () => {
  const preview = parseAssistantCommand("delete prepare slides", [task("a", "Prepare slides")]);
  assert.equal(preview.action.kind, "delete");
  assert.equal(preview.destructive, true);
  assert.equal(preview.requiresConfirmation, true);
});
test("ambiguous title asks for clarification", () => {
  const preview = parseAssistantCommand("complete prepare slides", [task("a", "Prepare slides"), task("b", "Prepare slides for work")]);
  assert.equal(preview.action.kind, "clarify");
  assert.equal(preview.candidates?.length, 2);
});
test("partial progress keeps the task open", () => {
  const preview = parseAssistantCommand("I did the introduction — next step: add the tables", [task("a", "Thesis")]);
  assert.equal(preview.action.kind, "progress");
  const rows = applyAssistantAction([task("a", "Thesis")], preview, true);
  assert.equal(rows[0]!.done, false);
  assert.equal(rows[0]!.nextStep, "Add the tables");
});
test("stale confirmation is rejected", () => {
  const preview = parseAssistantCommand("complete prepare slides", [task("a", "Prepare slides")]);
  assert.throws(() => applyAssistantAction([task("a", "Prepare slides", { revision: 2 })], preview, true), /Refresh/);
});
test("unconfirmed preview cannot mutate", () => {
  const preview = parseAssistantCommand("complete prepare slides", [task("a", "Prepare slides")]);
  assert.throws(() => applyAssistantAction([task("a", "Prepare slides")], preview, false), /Confirm/);
});
\ntest("confirmed delete uses the existing tombstone and keeps title out of the deleted row", () => {\n  const row = task("a", "Prepare slides");\n  const preview = parseAssistantCommand("delete prepare slides", [row]);\n  const rows = applyAssistantAction([row], preview, true);\n  assert.equal(rows[0]!.deleted, true);\n  assert.equal(rows[0]!.title, "Deleted");\n});\n