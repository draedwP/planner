import test from "node:test";
import assert from "node:assert/strict";
import { captureTaskNote } from "../src/capture.ts";

test("turns a plain note into a polished task draft", () => {
  assert.deepEqual(captureTaskNote("remind me to prepare the thesis outline"), {
    title: "Prepare the thesis outline", nextStep: null,
  });
});

test("keeps an optional next step and estimate", () => {
  assert.deepEqual(captureTaskNote("Prepare slides — next step: open the lecture notes, about 25 minutes"), {
    title: "Prepare slides", nextStep: "Open the lecture notes, about 25 minutes", estimateMinutes: 25,
  });
});

test("rejects an empty note", () => {
  assert.throws(() => captureTaskNote("   "), /short note/);
});
