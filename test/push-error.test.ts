import { test } from "node:test";
import assert from "node:assert/strict";
import { pushError } from "../src/push-error.ts";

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
