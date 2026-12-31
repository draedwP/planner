import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import * as webpush from "web-push";

const root = await mkdtemp(join(tmpdir(), "daymark-pairing-"));
const key = randomBytes(32).toString("hex");
const port = 4213;
const vapid = webpush.generateVAPIDKeys();
const server = spawn(process.execPath, ["scripts/private.ts"], {
  cwd: process.cwd(),
  env: { ...process.env, DAYMARK_KEY:key, DAYMARK_DB:join(root,"daymark.sqlite"), PORT:String(port), DAYMARK_QUESTION_KEY:randomBytes(32).toString("hex"),
    DAYMARK_PUSH_PUBLIC:vapid.publicKey, DAYMARK_PUSH_PRIVATE:vapid.privateKey, DAYMARK_PUSH_CONTACT:"mailto:owner@example.invalid" },
  stdio: "ignore",
});
try {
  const url = `http://127.0.0.1:${port}`;
  for (let i=0; i<30; i++) {
    try { if ((await fetch(url+"/api/tasks",{headers:{Authorization:"Bearer "+key}})).ok) break; }
    catch { /* server is still starting */ }
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const invite = await (await fetch(url+"/api/device/invite",{method:"POST",headers:{Authorization:"Bearer "+key}})).json();
  if (!/^[A-Z2-9]{8}$/.test(invite.code)) throw Error("Invalid pairing code");
  const paired = await (await fetch(url+"/api/device/pair",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:invite.code,label:"Synthetic phone"})})).json();
  if (!/^[0-9a-f]{64}$/.test(paired.token)) throw Error("Invalid device token");
  const tasks = await (await fetch(url+"/api/tasks",{headers:{Authorization:"Bearer "+paired.token}})).json();
  if (tasks.version !== 0 || !Array.isArray(tasks.rows)) throw Error("Device token could not sync");
  const listed = await (await fetch(url+"/api/device/list",{headers:{Authorization:"Bearer "+key}})).json();
  if (!Array.isArray(listed.devices) || listed.devices.length !== 1 || listed.devices[0].id !== paired.id)
    throw Error("Owner device list did not include the paired device");
  const hidden = await fetch(url+"/api/device/list",{headers:{Authorization:"Bearer "+paired.token}});
  if (hidden.status !== 401) throw Error("A paired device could manage the device list");
  // Revoking one device must stop its alerts and leave the others alone.
  const second = await (await fetch(url+"/api/device/invite",{method:"POST",headers:{Authorization:"Bearer "+key}})).json();
  const other = await (await fetch(url+"/api/device/pair",{method:"POST",body:JSON.stringify({code:second.code})})).json();
  const subscribed = () => {
    const db = new DatabaseSync(join(root,"daymark.sqlite"),{readOnly:true});
    try { return db.prepare("SELECT endpoint FROM devices ORDER BY endpoint").all().map(row=>row.endpoint.split("/").at(-1)).join(); }
    finally { db.close(); }
  };
  for (const [name,token] of [["lost",paired.token],["kept",other.token],["owner",key]]) {
    const saved = await fetch(url+"/api/push",{method:"PUT",headers:{Authorization:"Bearer "+token},body:JSON.stringify({
      endpoint:"https://web.push.apple.com/"+name,keys:{auth:"A".repeat(22),p256dh:vapid.publicKey}})});
    if (saved.status !== 204) throw Error("Could not register alerts");
  }
  for (const method of ["DELETE","PUT"]) {
    const denied = await fetch(url+"/api/push",{method,headers:{Authorization:"Bearer "+paired.token},body:JSON.stringify({
      endpoint:"https://web.push.apple.com/kept",keys:{auth:"B".repeat(22),p256dh:vapid.publicKey}})});
    if (denied.status !== 403) throw Error("A paired device changed another device's alerts: "+method+" "+denied.status);
  }
  // These requests start while the device is still paired and finish after it is revoked.
  const slow = [["PUT","/api/tasks",{version:0,rows:[]}],["PUT","/api/schedule",{morning:"07:00",evening:"21:00",revision:0}],
    ["POST","/api/check-in",{id:"a",expectedRevision:1,answer:"done"}],["POST","/api/question/status","0".repeat(64)],["PUT","/api/question",{}]].map(([method,path,value]) => {
    const body = typeof value === "string" ? value : JSON.stringify(value);
    const open = request(url+path,{method,headers:{Authorization:"Bearer "+paired.token,"Content-Length":body.length}});
    const status = new Promise((done,failed)=>{ open.on("response",r=>{ r.resume(); done(r.statusCode); }); open.on("error",failed); });
    open.write(body.slice(0,1));
    return {path,finish:()=>{ open.end(body.slice(1)); return status; }};
  });
  await new Promise(resolve=>setTimeout(resolve,300));
  const revoked = await fetch(url+"/api/device/revoke",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({id:paired.id})});
  if (revoked.status !== 204) throw Error("Device revocation failed");
  if (subscribed() !== "kept,owner") throw Error("Wrong alert subscriptions after revocation: "+subscribed());
  const afterRevoke = await fetch(url+"/api/tasks",{headers:{Authorization:"Bearer "+paired.token}});
  if (afterRevoke.status !== 401) throw Error("Revoked device token still worked");
  const late = await Promise.all(slow.map(async({path,finish})=>path+" "+await finish()));
  if (late.some(result=>!result.endsWith(" 401"))) throw Error("A revoked device could finish a request: "+late.join(", "));
  const replay = await fetch(url+"/api/device/pair",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:invite.code})});
  if (replay.status !== 401) throw Error("Pairing code was reusable");
  console.log("One-time device pairing, token auth and replay protection passed");
} finally {
  server.kill();
  await rm(root,{recursive:true,force:true});
}
