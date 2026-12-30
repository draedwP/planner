import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../scripts/cloud-check.mjs", import.meta.url), "utf8");

test("cloud deployment check uses a unique run id and cleans up by task id", () => {
  assert.match(source, /const runId = crypto\.randomUUID\(\)/);
  assert.match(source, /open\.add\(task\.id\)/);
  assert.match(source, /for \(const id of open\)/);
  assert.match(source, /find\(id\)/);
  assert.doesNotMatch(source, /for \(const title of open\)/);
});

test("alert delivery requires a real browser subscription", () => {
  assert.match(source, /DAYMARK_PUSH_SUBSCRIPTION/);
  assert.match(source, /requires DAYMARK_PUSH_SUBSCRIPTION/);
  assert.match(source, /if \(process\.argv\.includes\("--alert"\)\)/);
});
