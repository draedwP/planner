// Run after npm run build. Uses Cloudflare's local runtime, no account and synthetic data only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

const key = randomBytes(32).toString("hex"), chat = randomBytes(32).toString("hex");
const folder = mkdtempSync(tmpdir() + "/daymark-cloud-"), url = "http://127.0.0.1:4206";
let child, state = folder + "/first";
// The check that the owner runs after deploying.
async function check(...options) {
  const run = spawn(process.execPath, ["scripts/cloud-check.mjs", url, ...options], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DAYMARK_KEY: key, DAYMARK_CHAT_KEY: chat } });
  let output = "";
  for (const stream of [run.stdout, run.stderr]) stream.on("data", data => { output += data; });
  const code = await new Promise(done => run.on("close", done));
  assert.doesNotMatch(output, new RegExp(key + "|" + chat));
  return { code, output };
}
async function start(...vars) {
  child = spawn(process.env.WRANGLER || "npx", [...(process.env.WRANGLER ? [] : ["--yes", "wrangler@4.177.0"]), "dev", "--local",
    "--port", "4206", "--ip", "127.0.0.1", "--persist-to", state, "--show-interactive-dev-session=false",
    ...vars.flatMap(value => ["--var", value])], { detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { output += data; });
  for (let i = 0; ; i++) {
    try { await fetch(url + "/api/none"); return; }
    catch { if (i > 600 || child.exitCode !== null) throw Error("Did not start: " + output); await delay(100); }
  }
}
async function stop() {
  const ended = new Promise(done => child.on("exit", done));
  process.kill(-child.pid, "SIGTERM");
  await ended;
}
const send = (path, { token = key, ...init } = {}) => fetch(url + path, { redirect: "manual", ...init, headers: token ? { Authorization: "Bearer " + token } : {} });
const planner = async () => (await send("/api/tasks")).json();
const put = (version, rows, token) => send("/api/tasks", { method: "PUT", body: JSON.stringify({ version, rows }), token });
const tool = async (name, args = {}) => {
  const { result } = await (await send("/mcp", { method: "POST", token: chat,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json();
  return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
};
const row = { id: "a", title: "Практика", nextStep: null, revision: 1, plannedAt: null, dueAt: null, done: false, moves: 0, event: false };

try {
  await start();
  assert.equal((await send("/api/tasks")).status, 503);
  await stop();
  await start("DAYMARK_KEY:" + key, "DAYMARK_CHAT_KEY:" + chat);

  for (const path of ["/", "/index.html", "/sw.js", "/manifest.webmanifest"]) {
    const page = await send(path, { token: "" });
    assert.equal(page.status, 200, path);
    assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/, path);
  }
  for (const [path, token, status] of [["/api/tasks", "", 401], ["/api/tasks", chat, 401], ["/mcp", key, 401], ["/mcp", "", 401],
    ["/api/question/current", key, 204], ["/api/question/current", chat, 401], ["/api/question", key, 405], ["/api/push", chat, 401], ["/alerts", key, 404], ["/wrangler.jsonc", "", 404]])
    assert.equal((await send(path, { token })).status, status, path);
  console.log("App files are public, planner data and chat need their own keys");

  assert.deepEqual(await planner(), { version: 0, rows: [], shared: { morning: "08:30", evening: "20:30", revision: 0 } });
  const saved = await (await put(0, [row])).json();
  assert.deepEqual([saved.version, saved.rows], [1, [row]]);
  const done = { ...row, revision: 2, done: true };
  assert.equal((await put(0, [done])).status, 409);
  const race = await Promise.all([put(1, [done]), put(1, [{ ...done, nextStep: "x" }])]);
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
  for (const bad of [[], [row], [{ ...done, title: "Changed" }], [{ ...done, revision: 3, event: true, plannedAt: "2027-01-01T10:00:00.000Z" }]])
    assert.equal((await put(2, bad)).status, 409);
  for (const body of ["{", "null", '{"version":2,"rows":[{}]}', '{"version":2,"rows":[null]}'])
    assert.equal((await send("/api/tasks", { method: "PUT", body })).status, 400);
  assert.equal((await send("/api/tasks", { method: "PUT", body: "x".repeat(1_950_000) })).status, 413);
  assert.equal((await send("/api/tasks", { method: "DELETE" })).status, 405);
  assert.equal((await planner()).version, 2);
  const times = { morning: "07:30", evening: "21:00", revision: 0 };
  assert.deepEqual(await (await send("/api/schedule", { method: "PUT", body: JSON.stringify(times) })).json(), { ...times, revision: 1 });
  assert.equal((await send("/api/schedule", { method: "PUT", body: JSON.stringify(times) })).status, 409);
  console.log("Sync keeps the private server's rules");

  const { publicKey, times: shown } = await (await send("/api/push")).json();
  assert.match(publicKey, /^B[\w-]{86}$/);
  assert.equal(shown.morning, "07:30");
  const subscription = { endpoint: "https://web.push.apple.com/synthetic", keys: { auth: "A".repeat(22), p256dh: publicKey } };
  for (const [method, body, status] of [["PUT", { ...subscription, endpoint: "https://example.test/x" }, 400], ["PUT", subscription, 204], ["DELETE", subscription, 204]])
    assert.equal((await send("/api/push", { method, body: JSON.stringify(body) })).status, status);

  const device = (action, body, token = key) => send("/api/device/" + action, { method: body === undefined ? "GET" : "POST", body: body && JSON.stringify(body), token });
  for (const token of ["", chat, "0".repeat(64)]) {
    assert.equal((await device("invite", {}, token)).status, 401);
    assert.equal((await device("list", undefined, token)).status, 401);
  }
  const { code, expiresAt } = await (await device("invite", {})).json();
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.ok(expiresAt > Date.now() + 9 * 60_000 && expiresAt <= Date.now() + 10 * 60_000);
  for (const [body, status] of [[{ code: "AAAAAAAA" }, 401], [{ code: "a" }, 400], [{ code, label: "x".repeat(81) }, 400], [{}, 400]])
    assert.equal((await device("pair", body, "")).status, status);
  const pairs = await Promise.all([1, 2].map(() => device("pair", { code, label: "Synthetic phone" }, "")));
  assert.deepEqual(pairs.map(r => r.status).sort(), [200, 401]); // One code never signs in two devices.
  const phone = await pairs.find(r => r.status === 200).json();
  assert.match(phone.token, /^[a-f0-9]{64}$/);
  assert.equal((await send("/api/tasks", { token: phone.token })).status, 200);
  for (const [action, body] of [["invite", {}], ["list"], ["revoke", { id: phone.id }]])
    assert.equal((await device(action, body, phone.token)).status, 401, action);
  assert.equal((await send("/mcp", { method: "POST", body: "{}", token: phone.token })).status, 401);
  await stop();
  await start("DAYMARK_KEY:" + key, "DAYMARK_CHAT_KEY:" + chat);
  assert.equal((await send("/api/tasks", { token: phone.token })).status, 200);
  assert.equal((await (await send("/api/push")).json()).publicKey, publicKey); // Subscriptions stay valid.
  const { devices } = await (await device("list")).json();
  assert.deepEqual(devices.map(d => [d.id, d.label, d.revoked_at]), [[phone.id, "Synthetic phone", null]]);
  assert.doesNotMatch(JSON.stringify(devices), new RegExp(phone.token));
  assert.equal((await device("revoke", { id: "device:0" })).status, 400);
  assert.equal((await device("revoke", { id: phone.id })).status, 204);
  assert.equal((await device("revoke", { id: phone.id })).status, 404);
  assert.equal((await send("/api/tasks", { token: phone.token })).status, 401);
  console.log("Pairing codes work once, and a revoked device loses access");

  const preview = await tool("preview_change", { kind: "add", title: "Проверить бюджет", plannedAt: "2030-01-07 10:00", repeat: { every: "week", count: 4 } });
  assert.equal((await planner()).version, 2);
  assert.equal((await tool("confirm_change", { token: preview.token, summary: "Other" })).error, "The summary does not match the preview. Nothing was saved.");
  assert.equal((await tool("confirm_change", preview)).saved, true);
  assert.equal((await tool("confirm_change", preview)).saved, true);
  assert.deepEqual([(await planner()).version, (await planner()).rows.length], [3, 5]);
  await stop();
  await start("DAYMARK_KEY:" + key, "DAYMARK_CHAT_KEY:" + chat);
  assert.equal((await planner()).shared.morning, "07:30");
  assert.equal((await tool("list_tasks", { filter: "all" })).total, 4);
  assert.equal((await tool("undo_change", { token: preview.token })).undone, true);
  assert.equal((await tool("list_tasks", { filter: "all" })).total, 0);
  console.log("Chat changes, tasks and undo survive a restart");

  const used = await planner();
  await put(used.version, [...used.rows, { ...row, id: "real" }]);
  const before = await planner(), refused = await check();
  assert.equal(refused.code, 1);
  assert.match(refused.output, /already has tasks/);
  assert.deepEqual(await planner(), before);
  await stop();
  state = folder + "/second";
  await start("DAYMARK_KEY:" + key, "DAYMARK_CHAT_KEY:" + chat);
  // An early morning time lets the check-in part run at any hour.
  await send("/api/schedule", { method: "PUT", body: JSON.stringify({ morning: "00:00", evening: "20:30", revision: 0 }) });
  for (const [options, checkIn] of [[[], /OK  Check-in/], [["--alert"], /--  Check-in.*skipped/]]) { // It can be repeated, because it leaves no task behind.
    const { code, output } = await check(...options);
    assert.equal(code, 0, output);
    assert.match(output, checkIn);
    assert.equal((await planner()).rows.filter(r => !r.deleted).length, 0);
    assert.ok((await (await send("/api/device/list")).json()).devices.every(d => d.revoked_at));
  }
  console.log("The deployment check passes on a new planner and refuses one with tasks");
} finally {
  if (child?.exitCode === null) await stop();
  rmSync(folder, { recursive: true, force: true });
}
