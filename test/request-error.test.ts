import { test } from "node:test";
import assert from "node:assert/strict";
import { requestException } from "../src/request-error.ts";

test("private planner requests distinguish transport failures from server validation", () => {
  assert.equal(requestException(new DOMException("late", "AbortError"), "fallback"),
    "The request timed out. Check the connection and try again.");
  assert.equal(requestException(new TypeError("Failed to fetch"), "fallback"),
    "Could not reach the private planner. Check the connection and try again.");
  assert.equal(requestException(Object.assign(new Error("offline"), {name:"NetworkError"}), "fallback"),
    "Could not reach the private planner. Check the connection and try again.");
  assert.equal(requestException(new Error("This code is invalid"), "fallback"), "This code is invalid");
  assert.equal(requestException(undefined, "fallback"), "fallback");
});
