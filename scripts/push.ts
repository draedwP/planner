import type { DatabaseSync } from "node:sqlite";
import type { Entry } from "../src/plan.ts";
import { defaults, reminders } from "../src/reminders/schedule.ts";

type Device = { endpoint: string; keys: {auth:string; p256dh:string} };
type Send = (device: Device, body:string, ttl:number) => Promise<unknown>;
const hosts = new Set(["web.push.apple.com","fcm.googleapis.com","updates.push.services.mozilla.com"]);

function validate(device: Device) {
  if (typeof device?.endpoint !== "string" || typeof device.keys?.auth !== "string" ||
      typeof device.keys?.p256dh !== "string") throw Error("Invalid subscription");
  const url = new URL(device.endpoint);
  if (url.protocol !== "https:" || !hosts.has(url.hostname) || url.port ||
      url.username || url.password || url.hash || url.pathname === "/" ||
      !/^[\w-]{22}$/.test(device.keys.auth) || !/^[\w-]{87}$/.test(device.keys.p256dh))
    throw Error("Unsupported push subscription");
  return {endpoint:url.href, keys:{auth:device.keys.auth,p256dh:device.keys.p256dh}};
}

export function delivery(db:DatabaseSync, send:Send) {
  db.exec(`CREATE TABLE IF NOT EXISTS devices(endpoint TEXT PRIMARY KEY, subscription TEXT, since INTEGER);
    CREATE TABLE IF NOT EXISTS delivered(endpoint TEXT, alarm TEXT, expires INTEGER, PRIMARY KEY(endpoint,alarm))`);
  const remove = db.prepare("DELETE FROM devices WHERE endpoint=?");
  const stillRegistered = db.prepare("SELECT 1 FROM devices WHERE endpoint=? AND subscription=? AND since=?");
  let running = false;
  return {
    register(input:Device, now:number) {
      const device = validate(input);
      db.prepare("INSERT INTO devices VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET subscription=excluded.subscription")
        .run(device.endpoint,JSON.stringify(device),now);
    },
    remove(endpoint:string) {
      remove.run(endpoint);
      db.prepare("DELETE FROM delivered WHERE endpoint=?").run(endpoint);
    },
    async tick(rows:Entry[], now:number) {
      if (running) return;
      running = true;
      try {
        db.prepare("DELETE FROM delivered WHERE expires<=?").run(now);
        const due = reminders(rows,defaults,[]).filter(r=>r.kind==="deadline" &&
          r.at<=now && now-r.at<300000 && r.target>now);
        if (!due.length) return;
        const claim = db.prepare("INSERT OR IGNORE INTO delivered VALUES(?,?,?)");
        for (const record of db.prepare("SELECT * FROM devices").all()) {
          const device = validate(JSON.parse(String(record.subscription)));
          for (const alarm of due) {
            // A previous send can yield to device revocation or key rotation.
            if (!stillRegistered.get(device.endpoint,record.subscription,record.since)) break;
            if (alarm.at < Number(record.since) ||
                !claim.run(device.endpoint,alarm.key,alarm.target).changes) continue;
            try {
              await send(device,JSON.stringify({tag:alarm.key}),
                Math.max(1,Math.min(300,Math.floor((alarm.target-now)/1000))));
            } catch (error) {
              const code = (error as {statusCode?:number})?.statusCode;
              if (code===404 || code===410) {
                if (stillRegistered.get(device.endpoint,record.subscription,record.since)) remove.run(device.endpoint);
                break;
              }
              db.prepare("DELETE FROM delivered WHERE endpoint=? AND alarm=?").run(device.endpoint,alarm.key);
            }
          }
        }
      } finally { running=false; }
    }
  };
}
