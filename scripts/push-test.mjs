import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import * as webpush from "web-push";

const keys = webpush.generateVAPIDKeys();
const secret = randomBytes(32).toString("hex");
const child = spawn(process.execPath, ["scripts/private.ts"], {env:{
  ...process.env, PORT:"4194", DAYMARK_DB:":memory:", DAYMARK_KEY:secret,
  DAYMARK_PUSH_PUBLIC:keys.publicKey, DAYMARK_PUSH_PRIVATE:keys.privateKey,
  DAYMARK_PUSH_CONTACT:"mailto:test@example.invalid",
}});
const url = "http://127.0.0.1:4194/api/push";
const headers = {Authorization:"Bearer "+secret};
try {
  for(let i=0;i<50;i++){
    await delay(100);
    assert.equal(child.exitCode,null);
    try { if ((await fetch(url)).status===401) break; } catch {}
  }
  assert.equal((await fetch(url)).status,401);
  const config = await (await fetch(url,{headers})).json();
  assert.deepEqual(config,{publicKey:keys.publicKey,times:{morning:"08:30",evening:"20:30"}});
  const updated = {morning:"07:15",evening:"19:45"};
  assert.equal((await fetch(url.replace("/push","/schedule"),{
    method:"PUT",headers,body:JSON.stringify({...updated,revision:0})})).status,200);
  assert.deepEqual((await (await fetch(url,{headers})).json()).times,updated);
  const body = JSON.stringify({endpoint:"https://web.push.apple.com/synthetic",
    keys:{auth:"x".repeat(22),p256dh:"y".repeat(87)}});
  for (const method of ["PUT","DELETE"]) {
    assert.equal((await fetch(url,{method,body})).status,401);
    assert.equal((await fetch(url,{method,body,headers})).status,204);
  }
  console.log("Private push API passed with an empty in-memory planner");
} finally { child.kill(); }
