import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../scripts/cloud-check.mjs", import.meta.url), "utf8");

test("cloud deployment check uses a unique run id and cleans up by task id", () => {
  assert.match(source, /const runId = crypto\.randomUUID\(\)/);
  assert.match(source, /open\.set\(title, undefined\)/);
  assert.match(source, /for \(const \[title, id\] of open\)/);
  assert.match(source, /find\(id\)/);
  assert.doesNotMatch(source, /for \(const title of open\)/);
  assert.match(source, /const cleanupErrors = \[\]/);
  assert.match(source, /cleanupErrors\.push\("synthetic task"\)/);
  assert.match(source, /cleanupErrors\.push\("test device"\)/);
});

test("alert delivery does not retain the synthetic setup subscription", () => {
  assert.match(source, /const subscription = \{ endpoint:/);
  assert.match(source, /send\("\/api\/push", device\.token, "DELETE", subscription\)/);
  assert.match(source, /if \(process\.argv\.includes\("--alert"\)\)/);
  assert.doesNotMatch(source, /requires DAYMARK_PUSH_SUBSCRIPTION/);
});
