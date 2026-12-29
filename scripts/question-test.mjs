import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const owner = randomBytes(32).toString("hex");
const reader = randomBytes(32).toString("hex");
const child = spawn(process.execPath, ["scripts/private.ts"], {env:{
  PATH:process.env.PATH, PORT:"4197", DAYMARK_DB:":memory:", DAYMARK_KEY:owner,
  DAYMARK_QUESTION_KEY:reader, DAYMARK_MORNING:"00:00",
}});
const api = (path,key,method="GET",body) => fetch("http://127.0.0.1:4197/api/"+path,
  {headers:{Authorization:"Bearer "+key},method,body});
try {
  for(let i=0;i<50;i++){
    await delay(100);
    assert.equal(child.exitCode,null);
    try { if ((await api("question",reader)).status===204) break; } catch {}
  }
  assert.equal((await api("question",reader)).status,204);
  assert.equal((await api("question/current",owner)).status,204);
  assert.equal((await api("question/current",owner,"PUT")).status,405);
  assert.equal((await api("question",owner)).status,401);
  for(const path of ["question/current","tasks","push","check-in"])
    assert.equal((await api(path,reader)).status,401);
  assert.equal((await api("question",reader,"POST","DONE")).status,401);
  const shared = {morning:"00:00",evening:"20:30",revision:0};
  assert.deepEqual((await (await api("tasks",owner)).json()).shared,shared);
  const rows = [{id:"fixture",revision:1,title:"Private fixture",event:false,done:false,
    nextStep:null,dueAt:null,plannedAt:null,moves:0}];
  assert.equal((await api("tasks",owner,"PUT",JSON.stringify({version:0,rows}))).status,200);
  const body = await (await api("question",reader)).json();
  assert.deepEqual(Object.keys(body),["prompt"]);
  assert.ok(!body.prompt.includes("fixture"));
  const reply = body.prompt.match(/[a-f0-9]{32} DONE/)[0];
  const card = await api("question/current",owner);
  assert.equal(card.headers.get("cache-control"),"no-store");
  assert.deepEqual(await card.json(),{task:rows[0],slot:body.prompt.split(" ").slice(1,3).join(" "),token:reply.split(" ")[0]});
  const {change:preview,receipt} = await (await api("question",owner,"POST",reply)).json();
  assert.deepEqual(preview,{id:"fixture",expectedRevision:1,kind:"complete"});
  assert.deepEqual(await (await api("tasks",owner)).json(),{version:1,rows,shared});
  const save = (key=owner,change=preview) => api("question",key,"PUT",JSON.stringify({change,receipt}));
  const verify = (key=owner, value=receipt) => api("question/status",key,"POST",value);
  assert.equal((await verify(reader)).status,401);
  assert.equal((await verify()).status,404);
  assert.equal((await save(reader)).status,401);
  assert.equal((await save(owner,{...preview,kind:"progress",nextStep:"Edit"})).status,409);
  assert.deepEqual(await (await api("tasks",owner)).json(),{version:1,rows,shared});
  assert.equal((await save()).status,200);
  assert.equal((await save()).status,409);
  assert.equal((await api("question/current",owner)).status,204);
  assert.equal((await api("question",owner,"POST",reply)).status,409);
  const saved = await (await api("tasks",owner)).json();
  assert.equal(saved.version,2);
  assert.equal(saved.rows[0].done,true);
  assert.equal((await verify(owner,"bad")).status,400);
  assert.equal((await verify(owner,"0".repeat(64))).status,404);
  assert.equal((await api("question/status",owner)).status,405);
  for (let i=0;i<2;i++) {
    const status = await verify();
    assert.equal(status.headers.get("cache-control"),"no-store");
    assert.deepEqual(await status.json(),{slot:saved.confirmed[0],task:saved.rows[0]});
  }
  assert.deepEqual(await (await api("tasks",owner)).json(),saved);
  saved.rows.push({...rows[0],id:"second"});
  assert.equal((await api("tasks",owner,"PUT",JSON.stringify(saved))).status,200);
  assert.equal((await api("question",reader)).status,204);
  assert.equal((await verify()).status,200);
  saved.rows[0].revision++;
  saved.rows[0].title = "Later edit";
  assert.equal((await api("tasks",owner,"PUT",JSON.stringify({...saved,version:3}))).status,200);
  assert.equal((await verify()).status,409);
  const update = (key,fields) => api("schedule",key,"PUT",JSON.stringify(fields));
  const later = {morning:"09:15",evening:"21:30",revision:0};
  assert.equal((await update(reader,later)).status,401);
  for (const morning of ["24:00","21:30","7:00",null,42])
    assert.equal((await update(owner,{...later,morning})).status,400);
  assert.deepEqual(await (await update(owner,later)).json(),{...later,revision:1});
  assert.equal((await update(owner,shared)).status,409);
  const after = await (await api("tasks",owner)).json();
  assert.deepEqual(after.shared,{...later,revision:1});
  assert.equal(after.version,4);
  console.log("Shared check-in times, permissions and stale updates passed");
  console.log("Scoped question and owner confirmation passed");
} finally { child.kill(); }
