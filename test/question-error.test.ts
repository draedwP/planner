import { test } from "node:test";
import assert from "node:assert/strict";
import { questionException } from "../src/question-error.ts";

test("question bridge gives actionable timeout and network recovery", () => {
  assert.equal(questionException(new DOMException("late", "AbortError"), "fallback"),
    "The question service timed out. Check the connection and try again.");
  assert.equal(questionException(new TypeError("Failed to fetch"), "fallback"),
    "Could not reach the question service. Check the connection and try again.");
  assert.equal(questionException(Object.assign(new Error("offline"), {name:"NetworkError"}), "fallback"),
    "Could not reach the question service. Check the connection and try again.");
  assert.equal(questionException(new Error("Check the reply"), "fallback"), "Check the reply");
  assert.equal(questionException("offline", "fallback"), "fallback");
});
