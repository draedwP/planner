import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const root = await mkdtemp(join(tmpdir(), "daymark-pairing-"));
const key = randomBytes(32).toString("hex");
const port = 4198;
const server = spawn(process.execPath, ["scripts/private.ts"], {
  cwd: process.cwd(),
  env: { ...process.env, DAYMARK_KEY:key, DAYMARK_DB:join(root,"daymark.sqlite"), PORT:String(port) },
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
  const revoked = await fetch(url+"/api/device/revoke",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({id:paired.id})});
  if (revoked.status !== 204) throw Error("Device revocation failed");
  const afterRevoke = await fetch(url+"/api/tasks",{headers:{Authorization:"Bearer "+paired.token}});
  if (afterRevoke.status !== 401) throw Error("Revoked device token still worked");
  const replay = await fetch(url+"/api/device/pair",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:invite.code})});
  if (replay.status !== 401) throw Error("Pairing code was reusable");
  console.log("One-time device pairing, token auth and replay protection passed");
} finally {
  server.kill();
  await rm(root,{recursive:true,force:true});
}
