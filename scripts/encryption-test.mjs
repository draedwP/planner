import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const root = await mkdtemp(join(tmpdir(), "daymark-encryption-"));
const key = randomBytes(32).toString("hex");
const dataKey = randomBytes(32).toString("hex");
const port = 4199;
const server = spawn(process.execPath, ["scripts/private.ts"], {
  cwd: process.cwd(),
  env: { ...process.env, DAYMARK_KEY: key, DAYMARK_DATA_KEY: dataKey,
    DAYMARK_DB: join(root, "daymark.sqlite"), PORT: String(port) },
  stdio: "ignore",
});
try {
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 30; i++) {
    try { if ((await fetch(url + "/api/tasks", { headers: { Authorization: "Bearer " + key } })).ok) break; }
    catch { /* server is still starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const title = "Synthetic secret title";
  const saved = await fetch(url + "/api/tasks", {
    method: "PUT",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ version: 0, rows: [{ id: "synthetic", title, event: false, done: false,
      revision: 1, moves: 0, nextStep: null, plannedAt: null, dueAt: null }] }),
  });
  if (!saved.ok) throw Error(`Encrypted write failed: ${saved.status}`);
  const response = await (await fetch(url + "/api/tasks", { headers: { Authorization: "Bearer " + key } })).json();
  if (response.rows?.[0]?.title !== title) throw Error("Encrypted read did not restore the task title");
  const db = (await readFile(join(root, "daymark.sqlite"))).toString("utf8");
  if (db.includes(title)) throw Error("Plaintext task title was found in the SQLite file");
  console.log("AES-256-GCM planner-at-rest encryption passed");
} finally {
  server.kill();
  await rm(root, { recursive: true, force: true });
}
