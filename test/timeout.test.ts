import { test } from "node:test";
import assert from "node:assert/strict";
import { timeoutSignal } from "../src/timeout.ts";

test("network timeout helper returns an AbortSignal", () => {
  const signal = timeoutSignal(60_000);
  assert.equal(signal.aborted, false);
  assert.equal(typeof signal.addEventListener, "function");
});
