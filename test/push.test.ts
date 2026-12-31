import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { runInNewContext } from "node:vm";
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
  service.remove(device);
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
  const service = delivery(db,async()=>{count++;service.remove(device);});
  service.register(device,due-80*minute);
  await service.tick([task,{...task,id:"y"}],due-60*minute);
  assert.equal(count,1);
  db.close();
});

test("daily opt-in follows Tallinn summer time and skips answered or empty slots",async()=>{
  const db = new DatabaseSync(":memory:");
  const messages:string[] = [];
  const send = async (_:unknown, body:string) => messages.push(body);
  const morning = Date.parse("2027-03-28T05:30:00Z");
  const evening = morning+720*minute;
  const open = {...task,dueAt:null};
  const service = delivery(db,send);
  service.register(device,morning-minute);
  await service.tick([open],morning);
  assert.equal(messages.length,0);
  service.register({...device,checkIns:true},morning);
  await service.tick([],morning);
  await service.tick([{...open,done:true}],morning);
  await delivery(db,send,undefined,()=>true).tick([open],morning);
  assert.equal(messages.length,0);
  await service.tick([open],morning);
  await delivery(db,send).tick([open],morning+minute);
  await service.tick([open],evening);
  assert.deepEqual(messages.map(m=>JSON.parse(m).tag),
    ["check-in:2027-03-28 Morning","check-in:2027-03-28 Evening"]);
  db.close();
});

test("turning off check-ins keeps deadline alerts and honors a custom morning",async()=>{
  const db = new DatabaseSync(":memory:");
  const tags:string[] = [];
  const service = delivery(db,async (_,body)=>tags.push(JSON.parse(body).tag),
    {morning:"09:45",evening:"19:00"});
  const morning = Date.parse("2027-03-28T06:45:00Z");
  service.register({...device,checkIns:true},morning-120*minute);
  await service.tick([task],morning-75*minute);
  assert.equal(tags.length,0);
  await service.tick([task],morning);
  service.register({...device,checkIns:false},morning+minute);
  await service.tick([task],due-15*minute);
  await service.tick([task],Date.parse("2027-03-28T16:00:00Z"));
  assert.equal(tags.length,2);
  assert.equal(tags[0],"check-in:2027-03-28 Morning");
  assert.match(tags[1],/deadline/);
  db.close();
});

test("moving an already delivered check-in later cannot replay it after restart",async()=>{
  const db = new DatabaseSync(":memory:");
  const morning = Date.parse("2027-03-28T05:30:00Z");
  const times = {morning:"08:30",evening:"20:30"};
  const tags:string[] = [];
  const service = ()=>delivery(db,async (_,body)=>tags.push(JSON.parse(body).tag),times);
  service().register({...device,checkIns:true},morning-minute);
  for (const delta of [0,30,720,1440+30]) {
    if (delta===30) times.morning="09:00";
    await service().tick([{...task,dueAt:null}],morning+delta*minute);
  }
  assert.deepEqual(tags,["check-in:2027-03-28 Morning","check-in:2027-03-28 Evening","check-in:2027-03-29 Morning"]);
  db.close();
});

test("a schedule change during delivery defers remaining devices to the new time",async()=>{
  const db = new DatabaseSync(":memory:");
  const morning = Date.parse("2027-03-28T05:30:00Z");
  const times = {morning:"08:30",evening:"20:30"};
  const endpoints:string[] = [];
  const service = delivery(db,async d=>{endpoints.push(d.endpoint); times.morning="09:00";},times);
  for (const suffix of ["a","b"]) service.register({...device,endpoint:device.endpoint+suffix,checkIns:true},morning-minute);
  await service.tick([task],morning);
  assert.equal(endpoints.length,1);
  await service.tick([task],morning+30*minute);
  assert.equal(endpoints.length,2);
  assert.equal(new Set(endpoints).size,2);
  db.close();
});

test("a failed check-in is retryable within the new window after a schedule edit",async()=>{
  const db = new DatabaseSync(":memory:");
  const morning = Date.parse("2027-03-28T05:30:00Z");
  const times = {morning:"08:30",evening:"20:30"};
  const ttls:number[] = [];
  const service = delivery(db,async (_,body,ttl)=>{
    ttls.push(ttl);
    if (ttls.length===1) throw {statusCode:503};
    assert.equal(JSON.parse(body).tag,"check-in:2027-03-28 Morning");
  },times);
  service.register({...device,checkIns:true},morning-minute);
  await service.tick([task],morning);
  times.morning="09:00";
  for (const delta of [1,32,33]) await service.tick([task],morning+delta*minute);
  assert.deepEqual(ttls,[300,180]);
  db.close();
});

test("later devices skip finished and moved deadlines but retain independent occurrences",async()=>{
  for (const edit of [{done:true},{dueAt:new Date(due+minute*60).toISOString()}]) {
    const db = new DatabaseSync(":memory:");
    const sent:string[]=[];
    const sibling={...task,id:"sibling",dueAt:null};
    const now=due-60*minute;
    const service=delivery(db,async d=>sent.push(d.endpoint));
    for (const suffix of ["a","b"]) service.register({...device,endpoint:device.endpoint+suffix},now-minute);
    await service.tick([task,sibling],now,()=>({rows:[{...task,...edit},sibling],now}));
    assert.equal(sent.length,1);
    await service.tick([task,sibling],now+minute);
    assert.equal(new Set(sent).size,2);
    db.close();
  }
});

test("recheck eligibility after an earlier send and bound TTL by remaining delivery time",async()=>{
  const db=new DatabaseSync(":memory:");
  const ttls:number[]=[];
  const now=due-60*minute;
  const service=delivery(db,async (_,body,ttl)=>ttls.push(ttl));
  for (const suffix of ["a","b","c"]) service.register({...device,endpoint:device.endpoint+suffix},now-minute);
  await service.tick([task],now,()=>({rows:[task],now:now+ttls.length*3*minute}));
  assert.deepEqual(ttls,[300,120]);
  db.close();
});

test("a check-in stops when the last eligible task finishes during a send",async()=>{
  const db=new DatabaseSync(":memory:");
  const now=Date.parse("2027-03-28T05:30:00Z");
  let sent=0;
  const service=delivery(db,async ()=>sent++);
  for (const suffix of ["a","b"]) service.register({...device,endpoint:device.endpoint+suffix,checkIns:true},now-minute);
  await service.tick([task],now,()=>({rows:[{...task,done:true}],now}));
  assert.equal(sent,1);
  db.close();
});

test("failed refresh leaves remaining devices unclaimed and preserves the first delivery",async()=>{
  const db=new DatabaseSync(":memory:");
  const sent:string[]=[];
  const now=due-60*minute;
  const service=delivery(db,async d=>sent.push(d.endpoint));
  for (const suffix of ["a","b"]) service.register({...device,endpoint:device.endpoint+suffix},now-minute);
  await assert.rejects(service.tick([task],now,()=>{throw Error("Read unavailable");}),/Read unavailable/);
  assert.equal(sent.length,1);
  await service.tick([task],now+minute);
  assert.equal(sent.length,2);
  assert.equal(new Set(sent).size,2);
  db.close();
});

test("moving a work block preserves deadline pushes for other devices",async()=>{
  const db=new DatabaseSync(":memory:");
  const sent:string[]=[];
  const now=due-60*minute;
  const service=delivery(db,async (_,body)=>sent.push(body));
  for (const suffix of ["a","b"]) service.register({...device,endpoint:device.endpoint+suffix},now-minute);
  const updated={...task,revision:2,plannedAt:new Date(now+minute).toISOString()};
  await service.tick([task],now,()=>({rows:[updated],now}));
  assert.equal(sent.length,2);
  assert.equal(sent[0],sent[1]);
  db.close();
});
test("a reminder at the deadline itself is sent once, on time or shortly after",async()=>{
  const deadline = Date.parse("2027-01-04T10:00:00.000Z");
  const task = {id:"a",title:"Synthetic",nextStep:null,plannedAt:null,dueAt:new Date(deadline).toISOString(),
    remindBefore:[0],done:false,event:false,revision:1,moves:0};
  for (const late of [0,45_000]) {
    const db = new DatabaseSync(":memory:"), sent:{tag:string;ttl:number}[] = [];
    const push = delivery(db,async(_,body,ttl)=>{ sent.push({tag:JSON.parse(body).tag,ttl}); });
    push.register({endpoint:"https://web.push.apple.com/a",keys:{auth:"A".repeat(22),p256dh:"A".repeat(87)}},deadline-60_000);
    for (const minute of [-1,0,1,2,3,4,5,6]) await push.tick([task],deadline+late+minute*60_000);
    assert.deepEqual(sent.map(s=>JSON.parse(s.tag).at(-1)),[0]);
    assert.ok(sent[0].ttl>0 && sent[0].ttl<=300);
    db.close();
  }
});
test("the alert text fits the kind of alert",()=>{
  let push = (_:unknown)=>{}, text = "";
  const self = {addEventListener:(name:string,handler:typeof push)=>{ if (name==="push") push = handler; },
    registration:{showNotification:(_:string,{body}:{body:string})=>{ text = body; }}};
  runInNewContext(readFileSync(new URL("../scripts/worker.js",import.meta.url),"utf8"),{self,version:"test",digests:{}}); // The build adds these two.
  const show = (tag:string)=>{ push({data:{json:()=>({tag})},waitUntil(){}}); return text; };
  const at = "2027-01-04T10:00:00.000Z";
  assert.match(show(JSON.stringify(["deadline","a",at,0])),/deadline is now/);
  assert.match(show(JSON.stringify(["deadline","a",at,60])),/approaching/);
  assert.match(show("check-in:2027-01-04 Morning"),/check-in/);
});
