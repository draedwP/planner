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
  for(const path of ["tasks","push","check-in"])
    assert.equal((await api(path,reader)).status,401);
  assert.equal((await api("question",reader,"POST","DONE")).status,401);
  const rows = [{id:"fixture",revision:1,title:"Private fixture",event:false,done:false,
    nextStep:null,dueAt:null,plannedAt:null,moves:0}];
  assert.equal((await api("tasks",owner,"PUT",JSON.stringify({version:0,rows}))).status,200);
  const body = await (await api("question",reader)).json();
  assert.deepEqual(Object.keys(body),["prompt"]);
  assert.ok(!body.prompt.includes("fixture"));
  const reply = body.prompt.match(/[a-f0-9]{32} DONE/)[0];
  const {change:preview,receipt} = await (await api("question",owner,"POST",reply)).json();
  assert.deepEqual(preview,{id:"fixture",expectedRevision:1,kind:"complete"});
  assert.deepEqual(await (await api("tasks",owner)).json(),{version:1,rows});
  const save = (key=owner,change=preview) => api("question",key,"PUT",JSON.stringify({change,receipt}));
  assert.equal((await save(reader)).status,401);
  assert.equal((await save(owner,{...preview,kind:"progress",nextStep:"Edit"})).status,409);
  assert.deepEqual(await (await api("tasks",owner)).json(),{version:1,rows});
  assert.equal((await save()).status,200);
  assert.equal((await save()).status,409);
  assert.equal((await api("question",owner,"POST",reply)).status,409);
  const saved = await (await api("tasks",owner)).json();
  assert.equal(saved.version,2);
  assert.equal(saved.rows[0].done,true);
  saved.rows.push({...rows[0],id:"second"});
  assert.equal((await api("tasks",owner,"PUT",JSON.stringify(saved))).status,200);
  assert.equal((await api("question",reader)).status,204);
  console.log("Scoped question and owner confirmation passed");
} finally { child.kill(); }
