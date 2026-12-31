import { test } from "node:test";
import assert from "node:assert/strict";
import { key, planner, row } from "./cloud-planner.ts";

const morning = Date.parse("2027-01-04T06:30:00.000Z"); // 08:30 in Tallinn.
type Card = { slot: string; token: string; task: { id: string } };
type Preview = { change: object; receipt: string };
async function ready(t: any, time = morning) {
  t.mock.timers.enable({ apis: ["Date"], now: time });
  const cloud = planner();
  const read = async () => (await cloud.send("/api/tasks")).json() as Promise<{ version: number; rows: ReturnType<typeof row>[]; confirmed?: string[] }>;
  // The reply is plain text, as it is copied from the chat.
  const reply = (text: string, token = key) => cloud.object.fetch(new Request("https://daymark.example.test/api/question",
    { method: "POST", body: text, headers: { Authorization: "Bearer " + token } }));
  const verify = (receipt: string) => cloud.object.fetch(new Request("https://daymark.example.test/api/question/status",
    { method: "POST", body: receipt, headers: { Authorization: "Bearer " + key } }));
  await cloud.send("/api/tasks", "PUT", { version: 0, rows: [row("a", { dueAt: "2027-01-08T10:00:00.000Z" }), row("b")] });
  return { ...cloud, read, reply, verify };
}

test("a reply is previewed, then confirmed once", async t => {
  const { send, read, reply, verify } = await ready(t);
  const card = await (await send("/api/question/current")).json() as Card;
  assert.deepEqual([card.slot, card.task.id], ["2027-01-04 Morning", "a"]);
  const { change, receipt } = await (await reply(card.token + " DONE")).json() as Preview;
  assert.deepEqual(change, { id: "a", expectedRevision: 1, kind: "complete" });
  assert.equal((await read()).version, 1);
  assert.equal((await verify(receipt)).status, 404);
  assert.equal((await send("/api/question", "PUT", { change: { ...change, id: "b" }, receipt })).status, 409);
  assert.equal((await send("/api/question", "PUT", { change, receipt: "0".repeat(64) })).status, 409);
  assert.equal((await read()).version, 1);
  const answers = await Promise.all([1, 2].map(() => send("/api/question", "PUT", { change, receipt })));
  assert.deepEqual(answers.map(r => r.status).sort(), [200, 409]);
  const after = await read();
  assert.deepEqual([after.version, after.confirmed, after.rows.map(r => r.done)], [2, ["2027-01-04 Morning"], [true, false]]);
  assert.deepEqual(await (await verify(receipt)).json(), { slot: card.slot, task: after.rows[0] });
  assert.equal((await verify("bad")).status, 400);
  assert.equal((await send("/api/question/current")).status, 204);
  t.mock.timers.setTime(Date.parse("2027-01-04T18:30:00.000Z"));
  assert.equal((await (await send("/api/question/current")).json() as Card).slot, "2027-01-04 Evening");
});
test("partial progress stays open and keeps the deadline", async t => {
  const { send, read, reply } = await ready(t);
  const { token } = await (await send("/api/question/current")).json() as Card;
  const { change, receipt } = await (await reply(token + " NEXT Check the tables")).json() as Preview;
  assert.equal((await send("/api/question", "PUT", { change, receipt })).status, 200);
  const [task] = (await read()).rows;
  assert.deepEqual([task.done, task.nextStep, task.dueAt], [false, "Check the tables", "2027-01-08T10:00:00.000Z"]);
});
test("a stale preview, a wrong reply and an unknown device change nothing", async t => {
  const { send, read, reply } = await ready(t);
  const { token } = await (await send("/api/question/current")).json() as Card;
  for (const bad of ["", "DONE", "0".repeat(32) + " DONE", token + " DELETE"])
    assert.equal((await reply(bad)).status, 400, bad);
  assert.equal((await reply(token + " DONE", "b".repeat(64))).status, 401);
  const { change, receipt } = await (await reply(token + " DONE")).json() as Preview;
  const { version, rows } = await read();
  await send("/api/tasks", "PUT", { version, rows: [{ ...rows[0], revision: 2, title: "Edited" }, rows[1]] });
  assert.equal((await send("/api/question", "PUT", { change, receipt })).status, 409);
  assert.equal((await read()).rows[0].done, false);
});
test("a confirmation that fails halfway saves nothing and can be repeated", async t => {
  const { fault, send, read, reply, verify } = await ready(t);
  const { token } = await (await send("/api/question/current")).json() as Card;
  const { change, receipt } = await (await reply(token + " DONE")).json() as Preview;
  const before = await read();
  for (const query of ["INSERT INTO answered_slots", "INSERT INTO question_receipts", "DELETE FROM question_receipts"]) {
    fault.on = query;
    assert.equal((await send("/api/question", "PUT", { change, receipt })).status, 400, query);
    fault.on = "";
    assert.deepEqual(await read(), before, query);
    assert.equal((await verify(receipt)).status, 404, query);
  }
  assert.equal((await send("/api/question", "PUT", { change, receipt })).status, 200);
  assert.equal((await verify(receipt)).status, 200);
});
test("an answered check-in sends no alert", async t => {
  const { send, tick, reply } = await ready(t, morning - 60_000);
  let sent = 0;
  t.mock.method(globalThis, "fetch", async () => (sent++, new Response(null, { status: 201 })));
  const { publicKey } = await (await send("/api/push")).json() as { publicKey: string };
  for (const name of ["x", "y"])
    await send("/api/push", "PUT", { endpoint: "https://web.push.apple.com/" + name, keys: { auth: "A".repeat(22), p256dh: publicKey }, checkIns: true });
  t.mock.timers.setTime(morning);
  const { token } = await (await send("/api/question/current")).json() as Card;
  const preview = await (await reply(token + " DONE")).json() as Preview;
  await send("/api/question", "PUT", { change: preview.change, receipt: preview.receipt });
  await tick();
  assert.equal(sent, 0); // Task b is still open, so only the answer explains the silence.
});
