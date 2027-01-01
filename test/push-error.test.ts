import { test } from "node:test";
import assert from "node:assert/strict";
import { pushError, pushException } from "../src/push-error.ts";

test("push setup distinguishes credentials, configuration and outages", () => {
  assert.equal(pushError(401), "This private sync key is not valid.");
  assert.equal(pushError(403), "This device is not allowed to change push settings.");
  assert.equal(pushError(404), "Push setup is unavailable on this server.");
  assert.equal(pushError(503), "Push is not configured on this server.");
  assert.equal(pushError(408), "Push setup is busy. Wait a moment and try again.");
  assert.equal(pushError(429), "Push setup is busy. Wait a moment and try again.");
  assert.equal(pushError(500), "The push server is temporarily unavailable. Try again.");
  assert.equal(pushError(400), "Could not change push settings.");
});

test("push setup turns timeout exceptions into retry guidance", () => {
  assert.equal(pushException(new DOMException("late", "AbortError")), "Push setup timed out. Check the connection and try again.");
  assert.equal(pushException(new TypeError("Failed to fetch")), "Could not reach push setup. Check the connection and try again.");
  assert.equal(pushException(new TypeError("Permission request was rejected")), "Permission request was rejected");
  assert.equal(pushException(new Error("server unavailable")), "server unavailable");
  assert.equal(pushException("offline"), "Could not change push settings.");
});
