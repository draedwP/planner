// Run after npm run build. Synthetic data only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = await mkdtemp(join(tmpdir(), "daymark-encryption-")), file = join(root, "daymark.sqlite");
const random = () => randomBytes(32).toString("hex");
const key = random(), dataKey = random(), title = "Synthetic secret title";
const url = "http://127.0.0.1:4212/api/tasks", headers = { Authorization: "Bearer " + key };
let child;
async function start(DAYMARK_DATA_KEY) {
  child = spawn(process.execPath, ["scripts/private.ts"], { stdio: "ignore",
    env: { ...process.env, DAYMARK_KEY: key, DAYMARK_DATA_KEY, DAYMARK_DB: file, PORT: "4212" } });
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) return false;
    try { await fetch(url, { headers }); return true; } catch { await delay(50); }
  }
  throw Error("Server did not start");
}
async function stop() {
  if (child.exitCode !== null || child.signalCode) return;
  const ended = new Promise(done => child.on("exit", done));
  child.kill();
  await ended;
}
const put = (version, revision) => fetch(url, { method: "PUT", headers, body: JSON.stringify({ version, rows: [{ id: "synthetic",
  title, event: false, done: false, revision, moves: 0, nextStep: null, plannedAt: null, dueAt: null }] }) });
const planner = async () => (await fetch(url, { headers })).json();
const readableFile = async () => (await readFile(file)).includes(title);

try {
  assert.ok(await start(""));
  assert.equal((await put(0, 1)).status, 200);
  await stop();
  assert.equal(await readableFile(), true);

  // Turning encryption on also protects what was saved before.
  assert.ok(await start(dataKey));
  assert.equal(await readableFile(), false);
  const { version, rows } = await planner();
  assert.deepEqual([version, rows[0].title], [1, title]);
  assert.equal((await put(1, 2)).status, 200);
  assert.equal((await planner()).rows[0].revision, 2);
  await stop();
  assert.equal(await readableFile(), false);

  assert.equal(await start(random()), false);
  assert.equal(await start(""), false);
  assert.ok(await start(dataKey));
  assert.equal((await planner()).rows[0].revision, 2);
  console.log("Encrypted storage protects old and new tasks and refuses a wrong or missing key");
} finally {
  await stop();
  await rm(root, { recursive: true, force: true });
}
