import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import worker from "../cloud/worker.ts";
import { key, planner, row } from "./cloud-planner.ts";

const chat = "c".repeat(64), phone = "https://web.push.apple.com/phone";
type Rows = ReturnType<typeof row>[];

// Runs scripts/cloud-check.mjs against the real Worker code on this computer, without Cloudflare's runtime.
async function check(t: any, options: string[], after: (cloud: ReturnType<typeof planner>, rows: Rows, request: string) => Promise<void | Response>) {
  const cloud = planner();
  const rows = async () => (await (await cloud.send("/api/tasks")).json() as { rows: Rows }).rows;
  await cloud.send("/api/schedule", "PUT", { morning: "00:00", evening: "20:30", revision: 0 });
  const env = { DAYMARK_KEY: key, DAYMARK_CHAT_KEY: chat, ASSETS: { fetch: async () => new Response("app") },
    PLANNER: { idFromName: () => ({}), get: () => cloud.object } };
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    if (req.url === "/sw.js") return void res.end("app"); // Cloudflare serves files before the Worker runs.
    let response = await worker.fetch(new Request("http://127.0.0.1" + req.url, { method: req.method,
      headers: { Authorization: req.headers.authorization ?? "" }, body: parts.length ? Buffer.concat(parts) : undefined }), env as never);
    response = await after(cloud, await rows(), req.method + " " + req.url) ?? response;
    res.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const child = spawn(process.execPath, ["scripts/cloud-check.mjs", "http://127.0.0.1:" + (server.address() as AddressInfo).port, ...options],
    { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DAYMARK_KEY: key, DAYMARK_CHAT_KEY: chat } });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { output += data; });
  const code = await new Promise(done => child.on("close", done));
  assert.doesNotMatch(output, new RegExp(key + "|" + chat));
  return { code, output, rows: await rows() };
}

test("the deployment check never touches a task that it did not create", async t => {
  const own = row("real", { title: "Daymark check", plannedAt: "2040-01-01T10:00:00.000Z" });
  let added = false;
  const { code, output, rows } = await check(t, [], async (cloud, current) => {
    // Another device adds a task with a similar title while the check is running.
    if (added || !current.some(r => r.title.startsWith("Daymark check"))) return;
    added = true;
    const { version } = await (await cloud.send("/api/tasks")).json() as { version: number };
    await cloud.send("/api/tasks", "PUT", { version, rows: [...current, own] });
  });
  assert.equal(code, 0, output);
  assert.ok(added);
  assert.deepEqual(rows.filter(r => !("deleted" in r)), [own]);
});
test("the alert check reaches a phone that turned alerts on in the app, and keeps it subscribed", async t => {
  const sent: string[] = [];
  let subscribed = false, ticked = false;
  const { code, output, rows } = await check(t, ["--alert"], async (cloud, current) => {
    if (!subscribed) {
      subscribed = true;
      const { publicKey } = await (await cloud.send("/api/push")).json() as { publicKey: string };
      await cloud.send("/api/push", "PUT", { endpoint: phone, keys: { auth: "A".repeat(22), p256dh: publicKey } });
    }
    if (ticked || !current.some(r => "remindBefore" in r)) return;
    ticked = true;
    const later = Date.now() + 150_000;
    const clock = t.mock.method(Date, "now", () => later);
    const network = t.mock.method(globalThis, "fetch", async (url: string) => (sent.push(url), new Response(null, { status: 201 })));
    await cloud.tick();
    clock.mock.restore();
    network.mock.restore();
  });
  assert.equal(code, 0, output);
  assert.deepEqual(sent, [phone]);
  assert.ok(rows.every(r => "deleted" in r));
});
test("a deployment check that fails right after saving still removes its task", async t => {
  let failed = false;
  const { code, output, rows } = await check(t, [], async (_, current, request) => {
    if (failed || request !== "GET /api/tasks" || !current.some(r => !("deleted" in r))) return;
    failed = true;
    return new Response(null, { status: 503 });
  });
  assert.equal(code, 1, output);
  assert.match(output, /FAILED .*the planner did not answer/);
  assert.ok(failed);
  assert.ok(rows.length && rows.every(r => "deleted" in r), output);
});
