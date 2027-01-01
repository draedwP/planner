// Checks a new cloud deployment from the outside: node scripts/cloud-check.mjs https://daymark.NAME.workers.dev
// Uses one synthetic task and removes it again. Refuses to run on a planner that already has tasks.
// Add --alert to also send a real alert to devices where alerts are enabled.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

const [address] = process.argv.slice(2).filter(value => !value.startsWith("--"));
const base = new URL(address ?? "missing:");
if (base.protocol !== "https:" && base.hostname !== "127.0.0.1") throw Error("Give the https address of your deployment.");
const runId = crypto.randomUUID();
const checkTitle = "Daymark check " + runId;
const alertTitle = "Daymark alert check " + runId;

let hidden = false;
const input = createInterface({ input: process.stdin, terminal: process.stdin.isTTY,
  output: new Writable({ write(text, _, done) { if (!hidden) process.stdout.write(text); done(); } }) });
async function secret(name) {
  let value = process.env[name];
  if (!value) {
    process.stdout.write(name + " (hidden while you paste, then press Enter): ");
    hidden = true;
    value = (await input.question("")).trim();
    hidden = false;
    console.log();
  }
  if (!/^[a-f0-9]{64}$/.test(value)) throw Error(name + " must be 64 characters, 0-9 and a-f.");
  return value;
}

const send = (path, token, method = "GET", body) => fetch(new URL(path, base), { method, redirect: "error", signal: AbortSignal.timeout(15_000),
  headers: token ? { Authorization: "Bearer " + token } : {}, body: body === undefined || typeof body === "string" ? body : JSON.stringify(body) });
let step = "";
function expect(value, wanted, detail) {
  if (value !== wanted) throw Error(step + ": " + detail + " (expected " + wanted + ", got " + value + ")");
}
const passed = () => console.log("OK  " + step);

try {
  const key = await secret("DAYMARK_KEY"), chat = await secret("DAYMARK_CHAT_KEY");
  const planner = async () => {
    const response = await send("/api/tasks", key);
    if (response.status !== 200) {
      if (response.status === 401) throw Error(step + ": DAYMARK_KEY was not accepted. Check that both keys are saved and not swapped");
      throw Error(step + ": the planner did not answer normally (HTTP " + response.status + ")");
    }
    return response.json();
  };
  const tool = async (name, args) => {
    const response = await send("/mcp", chat, "POST", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    if (response.status !== 200) {
      if (response.status === 401) throw Error(step + ": DAYMARK_CHAT_KEY was not accepted");
      throw Error(step + ": the chat address did not answer normally (HTTP " + response.status + ")");
    }
    const { result } = await response.json();
    if (result.isError) throw Error(step + ": " + result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const save = async args => {
    const { token, summary } = await tool("preview_change", args);
    await tool("confirm_change", { token, summary });
    return token;
  };

  step = "App and access keys";
  for (const path of ["/", "/sw.js"]) expect((await send(path)).status, 200, path + " did not load");
  const { rows } = await planner();
  for (const [path, token] of [["/api/tasks", ""], ["/api/tasks", chat], ["/api/device/list", chat]])
    expect((await send(path, token)).status, 401, path + " is not protected");
  expect((await send("/mcp", key, "POST", "{}")).status, 401, "the chat address accepts the wrong key");
  expect((await send("/alerts", key)).status, 404, "an internal address is reachable");
  if (rows.some(row => !row.deleted))
    throw Error("This planner already has tasks, so the check stopped. Nothing was changed.");
  passed();

  let device;
  // Keep the unique title before saving as a fallback if the verification read fails.
  const open = new Map();
  const find = async id => (await planner()).rows.find(row => row.id === id && !row.deleted);
  const add = async (title, dueAt) => {
    open.set(title, undefined);
    const token = await save({ kind: "add", title, ...(dueAt ? { dueAt } : {}) });
    const task = (await planner()).rows.find(row => row.title === title && !row.deleted);
    if (!task) throw Error(step + ": confirmed synthetic task is missing");
    open.set(title, task.id);
    return { token, task };
  };
  try {
    step = "Pairing and sync";
    const { code } = await (await send("/api/device/invite", key, "POST", {})).json();
    device = await (await send("/api/device/pair", "", "POST", { code, label: "Deployment check" })).json();
    expect((await send("/api/tasks", device.token)).status, 200, "a paired device cannot sync");
    expect((await send("/api/device/list", device.token)).status, 401, "a paired device can manage devices");
    expect((await send("/api/device/pair", "", "POST", { code })).status, 401, "a code worked twice");
    passed();

    step = "Chat preview, save and undo";
    const { version } = await planner();
    await tool("preview_change", { kind: "add", title: checkTitle });
    expect((await planner()).version, version, "a preview changed the planner");
    const { token, task } = await add(checkTitle);
    expect(!!task, true, "the confirmed task is missing");
    await tool("undo_change", { token });
    expect(!!await find(task.id), false, "undo did not remove the task");
    passed();

    step = "Check-in preview and confirmation";
    const { task: questionTask } = await add(checkTitle);
    const question = await send("/api/question/current", device.token);
    if (question.status === 204) console.log("--  " + step + ": skipped. It is before the morning time, or this check-in is already answered.");
    else {
      const card = await question.json();
      const { change, receipt } = await (await send("/api/question", device.token, "POST", card.token + " NEXT Second step")).json();
      expect((await find(questionTask.id)).nextStep, null, "a preview changed the task");
      expect((await send("/api/question", device.token, "PUT", { change, receipt })).status, 200, "the answer was not saved");
      expect((await find(questionTask.id)).nextStep, "Second step", "the answer is missing");
      expect((await send("/api/question/status", device.token, "POST", receipt)).status, 200, "the receipt is missing");
      expect((await send("/api/question", device.token, "PUT", { change, receipt })).status, 409, "an answer was accepted twice");
      passed();
    }

    step = "Alert setup";
    const { publicKey } = await (await send("/api/push", device.token)).json();
    const subscription = { endpoint: "https://web.push.apple.com/daymark-check-setup-" + runId,
      keys: { auth: "A".repeat(22), p256dh: publicKey } };
    expect((await send("/api/push", device.token, "PUT", subscription)).status, 204, "a device could not turn alerts on");
    expect((await send("/api/push", device.token, "DELETE", subscription)).status, 204, "a device could not turn alerts off");
    passed();

    if (process.argv.includes("--alert")) {
      step = "Alert delivery";
      const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Tallinn", hourCycle: "h23", year: "numeric",
        month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(Date.now() + 12 * 60_000).map(part => [part.type, part.value]));
      const { task } = await add(alertTitle, `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`);
      await save({ kind: "set-reminder", id: task.id, expectedRevision: task.revision, remindBefore: [10] });
      console.log("??  " + step + ": close Daymark on your phone. An alert should arrive within 4 minutes.");
      if (process.stdin.isTTY && !/^y/i.test(await input.question("    Did it arrive? (y/n) "))) throw Error(step + ": no alert arrived");
      if (process.stdin.isTTY) passed();
    }
  } finally {
    // Always tidy up, also after a failure.
    const failed = step;
    step = "Clean-up";
    const cleanupErrors = [];
    for (const [title, id] of open) {
      try {
        const left = id
          ? await find(id)
          : (await planner()).rows.find(row => row.title === title && !row.deleted);
        if (left) await save({ kind: "delete", id: left.id, expectedRevision: left.revision });
      } catch { cleanupErrors.push("synthetic task"); }
    }
    if (device?.id) {
      try {
        expect((await send("/api/device/revoke", key, "POST", { id: device.id })).status, 204, "the test device is still paired");
        expect((await send("/api/tasks", device.token)).status, 401, "a revoked device still has access");
      } catch { cleanupErrors.push("test device"); }
    }
    if (cleanupErrors.length) throw Error("Clean-up incomplete: " + cleanupErrors.join(", "));
    passed();
    step = failed;
  }
  console.log("The deployment works. Now connect Claude and ask it: “Which tasks do I have today?”");
} catch (error) {
  console.error("FAILED  " + (error instanceof Error ? error.message : "Unknown error"));
  process.exitCode = 1;
} finally { input.close(); }
