import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { delivery } from "../scripts/push.ts";

const device = {endpoint:"https://web.push.apple.com/synthetic", keys:{auth:"x".repeat(22),p256dh:"y".repeat(87)}};
const due = Date.parse("2027-03-28T11:00:00Z");
const minute = 60000;
const task = { id:"x", revision:1, title:"Private draft", nextStep:"Private step", plannedAt:null,
  dueAt:new Date(due).toISOString(), event:false, done:false, moves:0 };

test("server sends once per deadline offset, without titles, even across a restart", async()=>{
  const db = new DatabaseSync(":memory:");
  const messages:string[] = [];
  const send = async (_:unknown, body:string) => messages.push(body);
  const first = delivery(db,send);
  first.register(device,due-1500*minute);
  for (const lead of [1440,60,15]) {
    const now = due-lead*minute;
    await first.tick([task],now);
    await delivery(db,send).tick([task],now+minute);
  }
  assert.equal(messages.length,3);
  assert.equal(new Set(messages).size,3);
  assert.ok(messages.every(m=>!m.includes("Private")));
  db.close();
});

test("ignore completed tasks, events, late reminders and revoked subscriptions",async()=>{
  const db = new DatabaseSync(":memory:");
  let count = 0;
  const service = delivery(db,async()=>count++);
  service.register(device,due-80*minute);
  await service.tick([{...task,done:true},{...task,id:"y",event:true}],due-60*minute);
  await service.tick([task],due-54*minute);
  service.remove(device.endpoint);
  await service.tick([task],due-15*minute);
  assert.equal(count,0);
  db.close();
});

test("retry transient failures and retire expired subscriptions",async()=>{
  const db = new DatabaseSync(":memory:");
  let count = 0;
  const service = delivery(db,async()=>{throw {statusCode:++count===1?503:410};});
  service.register(device,due-80*minute);
  for (const lead of [60,59,58,15]) await service.tick([task],due-lead*minute);
  assert.equal(count,2);
  db.close();
});

test("reject unrecognized endpoints and malformed keys",()=>{
  const db = new DatabaseSync(":memory:");
  const service = delivery(db,async()=>{});
  assert.throws(()=>service.register({...device,endpoint:"https://example.invalid/test"},0));
  assert.throws(()=>service.register({...device,keys:{...device.keys,auth:"bad"}},0));
  db.close();
});

test("revoking a device mid-batch stops subsequent alerts",async()=>{
  const db = new DatabaseSync(":memory:");
  let count=0;
  const service = delivery(db,async()=>{count++;service.remove(device.endpoint);});
  service.register(device,due-80*minute);
  await service.tick([task,{...task,id:"y"}],due-60*minute);
  assert.equal(count,1);
  db.close();
});
