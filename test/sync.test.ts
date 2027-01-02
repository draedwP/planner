import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Entry } from "../src/plan.ts";
import { exchange, reconcile, rejoin } from "../src/sync.ts";

const t = { id:"x", revision:1, title:"Practice", plannedAt:null, dueAt:null,
  done:false, event:false, nextStep:null, moves:0 };
const row = t;
const done = {...t, revision:2, done:true};
const edited = {...t, revision:2, nextStep:"Review"};

test("pull remote completion and push independent offline edits",()=>{
  assert.deepEqual(reconcile([t],[t],[done]),[done]);
  assert.deepEqual(reconcile([t],[edited],[t]),[edited]);
  assert.deepEqual(reconcile([t],[done],[done]),[done]);
});
test("simultaneous edits preserve both versions",()=>{
  const rows = reconcile([t],[edited],[done]);
  assert.deepEqual(rows[0], done);
  assert.notEqual(rows[1].id,t.id);
  assert.equal(rows[1].nextStep,"Review");
  assert.equal(rows[1].done,false);
});
test("reject ambiguous IDs and missing history",()=>{
  assert.throws(()=>reconcile([], [t,t], []));
  assert.throws(()=>reconcile([t],[edited],[]));
  assert.throws(()=>reconcile([],[],[{...t,id:"import:1"}]));
});
test("sync accepts the three calendar categories and rejects unknown values",()=>{
  for (const category of ["work", "university", "personal"])
    assert.deepEqual(reconcile([t],[{...t,category}],[t]),[{...t,category}]);
  assert.throws(() => reconcile([t],[{...t,category:"other" as never}],[t]), /calendar category/);
});

// A synthetic server. When lose is set, the write is stored but its response never arrives.
function serve(t: TestContext, rows: Entry[]) {
  const server = { version: 1, rows, lose: false, reject: false };
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "PUT") {
      if (server.reject) return new Response(null, { status: 409 });
      server.rows = JSON.parse(String(init.body)).rows;
      server.version++;
      if (server.lose) throw Error("Connection lost");
    }
    return Response.json({ version: server.version, rows: server.rows });
  });
  return server;
}
test("retrying after a lost response does not duplicate a conflict copy",async t=>{
  const server = serve(t,[done]);
  server.lose = true;
  await assert.rejects(exchange("key",[row],[edited]));
  server.lose = false;
  const rows = await exchange("key",[row],[edited]);
  assert.equal(rows.length,2);
  assert.deepEqual(rows[0],done);
  assert.equal(rows[1].nextStep,"Review");
});
test("a conflict copy finished elsewhere is not created again on retry",()=>{
  const [kept,copy] = reconcile([row],[edited],[done]);
  const rows = reconcile([row],[edited],[kept,{...copy,revision:2,done:true}]);
  assert.deepEqual(rows.map(r=>r.done),[true,true]);
});
test("editing on after a lost response does not conflict with this device's own upload",async t=>{
  const server = serve(t,[row]);
  let sent: Entry[] = [];
  const attempt = (local: Entry[]) => exchange("key",[row],local,sent,async rows=>{ sent = rows; });
  server.lose = true;
  await assert.rejects(attempt([edited]));
  // The next upload is refused, so the server still holds the first one.
  const newer = {...edited, revision:3, nextStep:"Send"};
  server.lose = false;
  server.reject = true;
  await assert.rejects(attempt([newer]));
  server.reject = false;
  assert.deepEqual(await attempt([newer]),[newer]);
});
test("another device's version is still kept after a lost response",async t=>{
  const server = serve(t,[done]);
  let sent: Entry[] = [];
  const attempt = (local: Entry[]) => exchange("key",[row],local,sent,async rows=>{ sent = rows; });
  server.lose = true;
  await assert.rejects(attempt([edited]));
  server.lose = false;
  const rows = await attempt([{...edited, revision:3, nextStep:"Send"}]);
  assert.deepEqual(rows[0],done);
  assert.ok(rows.some(r=>r.nextStep==="Send"));
});

test("sync exposes only verified confirmation periods, including after upload",async t=>{
  const slot = "2027-01-03 Morning";
  let broken = false;
  const seen:string[][] = [];
  t.mock.method(globalThis,"fetch",async (_url:string, init:RequestInit)=>{
    if (init.method==="GET") return Response.json({version:1,rows:[row],confirmed:[slot]});
    return Response.json({version:2,rows:[edited],confirmed:broken ? ["unknown"] : [slot,"2027-01-03 Evening"]});
  });
  const run = (local:Entry[])=>exchange("key",[row],local,[],undefined,slots=>seen.push(slots));
  await run([row]);
  await run([edited]);
  broken = true;
  await assert.rejects(run([edited]),/Invalid check-in status/);
  assert.deepEqual(seen,[[slot],[slot,"2027-01-03 Evening"]]);
});

test("temporary server outages leave a session retryable on both reads and writes",async t=>{
  let status = 503;
  let writing = false;
  t.mock.method(globalThis,"fetch",async (_url:string, init:RequestInit)=>{
    if (writing && init.method==="GET") return Response.json({version:1,rows:[row]});
    return new Response(null,{status});
  });
  for (writing of [false,true]) {
    for (status of [408,500,502,503,504])
      await assert.rejects(exchange("key",[row],[edited]),{name:"SyncRetry"});
    for (status of [401,403,429])
      await assert.rejects(exchange("key",[row],[edited]),{name:"SyncPaused"});
  }
});
test("invalid remote content pauses sync before any upload",async t=>{
  let calls = 0;
  t.mock.method(globalThis,"fetch",async ()=>{
    calls++;
    return Response.json({version:1,rows:[row,row]});
  });
  await assert.rejects(exchange("key",[],[edited]),{name:"SyncPaused"});
  assert.equal(calls,1);
});

test("sync validates the shared schedule before exposing it",async t=>{
  const shared = {morning:"07:30",evening:"20:15",revision:1};
  const seen:unknown[] = [];
  t.mock.method(globalThis,"fetch",async ()=>Response.json({version:1,rows:[row],shared}));
  const run = ()=>exchange("key",[row],[row],[],undefined,(_,times)=>seen.push(times));
  await run();
  assert.deepEqual(seen,[shared]);
  shared.morning = "21:30";
  await assert.rejects(run(),{name:"SyncPaused"});
  assert.equal(seen.length,1);
});

const finished = {...t, revision:5, done:true};
const older = {...t, revision:3};
test("a server restored from an old backup cannot undo completed work",async t=>{
  const server = serve(t,[older]);
  await assert.rejects(exchange("key",[finished],[finished]),{name:"SyncHistory"});
  server.rows = [{...finished, title:"Rewritten"}];
  await assert.rejects(exchange("key",[finished],[finished]),{name:"SyncHistory"});
  server.rows = [];
  await assert.rejects(exchange("key",[finished],[finished]),{name:"SyncHistory"});
  assert.equal(server.version,1);
});
test("merging after a server restore keeps the latest version and copies the other",async t=>{
  const other = {...row, id:"y"};
  const server = serve(t,[older]);
  const attempt = () => exchange("key",[finished,other],[finished,other],[],undefined,undefined,true);
  server.lose = true;
  await assert.rejects(attempt(),{name:"SyncRetry"});
  server.lose = false;
  const rows = await attempt();
  assert.deepEqual(rows,server.rows);
  assert.deepEqual(rows.find(r=>r.id===finished.id),finished);
  assert.deepEqual(rows.find(r=>r.id===other.id),other);
  // The server's version could hold an edit made after the restore, so it stays for review.
  const copies = rows.filter(r=>r.id.includes(":conflict:"));
  assert.deepEqual(copies.map(r=>[r.done,r.title]),[[false,"Conflict · Practice"]]);
});
test("a merge accepts newer server work and keeps unsynced local edits",()=>{
  assert.deepEqual(rejoin([row],[row],[finished]),[finished]);
  const rows = rejoin([row],[edited],[finished]);
  assert.deepEqual(rows[0],finished);
  assert.equal(rows[1].nextStep,"Review");
  assert.deepEqual(rejoin([row],[edited],[done])[0],done);
});
