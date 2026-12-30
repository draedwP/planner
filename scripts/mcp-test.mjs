// Run after npm run build. Synthetic data only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const key = randomBytes(32).toString("hex"), chat = randomBytes(32).toString("hex");
const children = [];
function start(script, args, env) {
  const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  child.errors = "";
  child.stderr.on("data", data => { child.errors += data; });
  children.push(child);
  return child;
}
const api = "http://127.0.0.1:4202/api/tasks", headers = { Authorization: "Bearer " + key };
const stored = async () => (await (await fetch(api, { headers })).json()).rows;

// Passes everything to the private server, but can drop the answer after a save arrived.
let lose = false, compete = 0, uploads = 0;
const proxy = createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  if (req.method === "PUT") uploads++;
  if (req.method === "PUT" && compete) { // Another device saves a different task first.
    compete--;
    const { version, rows } = await (await fetch(api, { headers })).json();
    const other = rows.find(row => row.id === "other");
    const next = other ? rows.map(row => row === other ? { ...row, revision: row.revision + 1 } : row)
      : [...rows, { id: "other", title: "Other", nextStep: null, revision: 1, plannedAt: null, dueAt: null, done: false, moves: 0, event: false }];
    assert.equal((await fetch(api, { method: "PUT", headers, body: JSON.stringify({ version, rows: next }) })).status, 200);
  }
  const response = await fetch("http://127.0.0.1:4202" + req.url, { method: req.method, headers: { authorization: req.headers.authorization }, body: parts.length ? Buffer.concat(parts) : undefined });
  const body = Buffer.from(await response.arrayBuffer());
  if (lose && req.method === "PUT") { lose = false; return res.destroy(); }
  res.writeHead(response.status).end(body);
});

try {
  start("scripts/private.ts", [], { PORT: "4202", DAYMARK_DB: ":memory:", DAYMARK_KEY: key });
  await new Promise(done => proxy.listen(4203, "127.0.0.1", done));
  for (let i = 0; ; i++) {
    try { await stored(); break; } catch (error) { if (i > 100) throw error; await delay(50); }
  }

  const desktop = start("scripts/mcp.ts", [], { DAYMARK_URL: "http://127.0.0.1:4203", DAYMARK_KEY: key });
  const waiting = new Map();
  createInterface({ input: desktop.stdout }).on("line", line => {
    const message = JSON.parse(line); // Anything but protocol messages on stdout breaks a chat app.
    waiting.get(message.id)(message);
  });
  let id = 0;
  const send = (method, params) => new Promise((resolve, reject) => {
    waiting.set(++id, resolve);
    setTimeout(() => reject(Error("No answer to " + method + " " + desktop.errors)), 8000).unref();
    desktop.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const tool = async (name, args = {}) => {
    const { result } = await send("tools/call", { name, arguments: args });
    const text = result.content[0].text;
    return result.isError ? { error: text } : JSON.parse(text);
  };
  const save = async args => {
    const { token, summary } = await tool("preview_change", args);
    return { token, summary, result: await tool("confirm_change", { token, summary }) };
  };

  const hello = await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(hello.result.protocolVersion, "2025-06-18");
  desktop.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const { tools } = (await send("tools/list")).result;
  assert.deepEqual(tools.filter(t => t.annotations.readOnlyHint).map(t => t.name), ["list_tasks", "preview_change"]);

  // A preview saves nothing. Confirming needs the exact summary and is safe to repeat.
  const preview = await tool("preview_change", { kind: "add", title: "Подготовить план диплома", nextStep: "Открыть заметки" });
  assert.deepEqual(await stored(), []);
  assert.match((await tool("confirm_change", { token: preview.token, summary: "Add something else" })).error, /does not match/);
  assert.match((await tool("undo_change", { token: preview.token })).error, /never saved/);
  assert.deepEqual(await stored(), []);
  lose = true;
  assert.equal((await tool("confirm_change", { token: preview.token, summary: preview.summary })).saved, true);
  assert.equal((await tool("confirm_change", { token: preview.token, summary: preview.summary })).saved, true);
  assert.equal(uploads, 1);
  let [task] = await stored();
  assert.equal((await stored()).length, 1);
  assert.equal(task.title, "Подготовить план диплома");

  const target = { id: task.id, expectedRevision: 1 };
  await save({ kind: "progress", ...target, nextStep: "Проверить таблицы" });
  [task] = await stored();
  assert.deepEqual([task.done, task.nextStep, task.revision], [false, "Проверить таблицы", 2]);
  assert.match((await tool("preview_change", { kind: "complete", ...target })).error, /changed/);

  // Another device edits the task between preview and confirmation.
  const late = await tool("preview_change", { kind: "delete", id: task.id, expectedRevision: 2 });
  const { version, rows } = await (await fetch(api, { headers })).json();
  const put = await fetch(api, { method: "PUT", headers, body: JSON.stringify({ version, rows: [{ ...rows[0], revision: 3, title: "Edited elsewhere" }] }) });
  assert.equal(put.status, 200);
  assert.match((await tool("confirm_change", { token: late.token, summary: late.summary })).error, /Nothing was saved/);
  assert.equal((await stored())[0].title, "Edited elsewhere");

  const removed = await save({ kind: "delete", id: task.id, expectedRevision: 3 });
  assert.equal((await stored())[0].title, "Deleted");
  assert.equal((await tool("list_tasks", { filter: "all" })).total, 0);
  assert.equal((await tool("undo_change", { token: removed.token })).undone, true);
  assert.equal((await tool("undo_change", { token: removed.token })).undone, true);
  assert.deepEqual((await stored()).map(r => [r.title, r.revision, r.nextStep]), [["Edited elsewhere", 5, "Проверить таблицы"]]);

  const series = await save({ kind: "add", title: "Проверить бюджет", plannedAt: "2030-01-07 10:00", repeat: { every: "week", count: 4 } });
  assert.equal((await stored()).length, 5);
  await tool("undo_change", { token: series.token });
  assert.equal((await stored()).filter(r => !r.deleted).length, 1);

  // Another device wins the race while a confirmed change is being saved.
  const current = async id => (await stored()).find(row => row.id === id);
  compete = 2;
  const raced = await save({ kind: "edit", id: task.id, expectedRevision: 5, area: "Home" });
  assert.equal(raced.result.saved, true);
  assert.equal((await current(task.id)).area, "Home");
  assert.equal((await current("other")).revision, 2);
  compete = 99;
  const refused = await tool("preview_change", { kind: "edit", id: task.id, expectedRevision: 6, area: "Never" });
  assert.match((await tool("confirm_change", { token: refused.token, summary: refused.summary })).error, /Could not verify/);
  compete = 0;
  assert.equal((await current(task.id)).area, "Home");
  assert.equal((await send("tools/call", { name: "constructor", arguments: {} })).error.code, -32602);
  assert.equal((await send("resources/list")).error.code, -32601);
  console.log("Preview, confirmation, lost answer, competing edit, undo and series passed over a desktop connection");

  start("scripts/mcp.ts", ["--http"], { PORT: "4204", DAYMARK_URL: "http://127.0.0.1:4202", DAYMARK_KEY: key, DAYMARK_CHAT_KEY: chat });
  const post = (body, token = chat, path = "/mcp") => fetch("http://127.0.0.1:4204" + path, { method: "POST", body,
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: "Bearer " + token } : {}) } });
  const list = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_tasks", arguments: { filter: "all" } } });
  for (let i = 0; ; i++) {
    try { await post(list); break; } catch (error) { if (i > 100) throw error; await delay(50); }
  }
  assert.equal((await post(list, "")).status, 401);
  assert.equal((await post(list, key)).status, 401);
  assert.equal((await post(list, chat, "/api/tasks")).status, 404);
  assert.equal((await fetch(api, { headers: { Authorization: "Bearer " + chat } })).status, 401);
  assert.equal((await post("x".repeat(70_000))).status, 413);
  assert.equal((await (await post("{")).json()).error.code, -32700);
  assert.equal((await post('{"jsonrpc":"2.0","method":"notifications/initialized"}')).status, 202);
  assert.equal(JSON.parse((await (await post(list)).json()).result.content[0].text).total, 2);
  for (const child of children) assert.doesNotMatch(child.errors, new RegExp([key, chat, "диплома", "Edited"].join("|")));
  console.log("Remote connection accepts only its own key and exposes nothing but the tools");

  // The chat key and the planner key must differ, and the planner key never travels in the clear.
  for (const env of [{ DAYMARK_CHAT_KEY: key }, { DAYMARK_CHAT_KEY: "" }, { DAYMARK_CHAT_KEY: chat, DAYMARK_URL: "http://example.test" }]) {
    const child = start("scripts/mcp.ts", ["--http"], { PORT: "4205", DAYMARK_KEY: key, ...env });
    assert.notEqual(await new Promise(done => child.on("exit", done)), 0);
    assert.doesNotMatch(child.errors, new RegExp(key));
  }
  console.log("Unsafe settings are refused at start");
} finally {
  for (const child of children) child.kill();
  proxy.close();
}
