import type { Entry } from "../src/plan.ts";
import { deadlineTarget } from "../src/reminders/target.ts";
import { period } from "../src/daily.ts";
import { coach } from "../src/coach/coach.ts";
import { DAY, dailyInstant, defaults, reminders } from "../src/reminders/schedule.ts";

// The part of node:sqlite used here, so the cloud version can supply its own storage.
type Value = string | number;
export type Database = {
  exec(query:string): unknown;
  prepare(query:string): { run(...values:Value[]): {changes:number|bigint}; get(...values:Value[]): unknown; all(...values:Value[]): unknown[] };
};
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

// Alerts wait at most five minutes and never pass the deadline, unless they are set for the deadline itself.
const end = ({at,target}:{at:number;target:number}) => target>at ? Math.min(at+300000,target) : at+300000;

export function delivery(db:Database, send:Send,
  times = {morning:"08:30", evening:"20:30"}, answered = (_slot:string)=>false) {
  db.exec(`CREATE TABLE IF NOT EXISTS devices(endpoint TEXT PRIMARY KEY, subscription TEXT, since INTEGER);
    CREATE TABLE IF NOT EXISTS delivered(endpoint TEXT, alarm TEXT, expires INTEGER, PRIMARY KEY(endpoint,alarm));
    CREATE TABLE IF NOT EXISTS subscribers(endpoint TEXT PRIMARY KEY, owner TEXT)`);
  const remove = db.prepare("DELETE FROM devices WHERE endpoint=?");
  const stillRegistered = db.prepare("SELECT 1 FROM devices WHERE endpoint=? AND subscription=? AND since=?");
  function forget(endpoint:string) {
    remove.run(endpoint);
    db.prepare("DELETE FROM subscribers WHERE endpoint=?").run(endpoint);
  }
  // A paired device may change only its own subscription. The same browser, paired again,
  // is recognized by the subscription's keys, because an address alone proves nothing.
  function mayChange(endpoint:string, keys:Device["keys"] | undefined, caller:string) {
    const saved = db.prepare("SELECT subscription,owner FROM devices LEFT JOIN subscribers USING(endpoint) WHERE endpoint=?")
      .get(endpoint) as {subscription:string; owner:string|null} | undefined;
    if (!saved || caller === "owner" || saved.owner === caller) return true;
    const own = (JSON.parse(saved.subscription) as Device).keys;
    return keys?.auth === own.auth && keys?.p256dh === own.p256dh;
  }
  let running = false;
  return {
    register(input:Device & {checkIns?:boolean}, now:number, caller = "owner") {
      const device = validate(input);
      if (!mayChange(device.endpoint,device.keys,caller)) return false;
      db.prepare("INSERT INTO devices VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET subscription=excluded.subscription")
        .run(device.endpoint,JSON.stringify({...device,checkIns:input.checkIns===true}),now);
      db.prepare("INSERT OR REPLACE INTO subscribers VALUES(?,?)").run(device.endpoint,caller);
      return true;
    },
    // Stops alerts for one revoked device, whichever browser subscriptions it made.
    revoke(owner:string) {
      for (const {endpoint} of db.prepare("SELECT endpoint FROM subscribers WHERE owner=?").all(owner) as {endpoint:string}[]) this.remove({endpoint});
    },
    remove({endpoint,keys}:{endpoint:string; keys?:Device["keys"]}, caller = "owner") {
      if (!mayChange(endpoint,keys,caller)) return false;
      forget(endpoint);
      db.prepare("DELETE FROM delivered WHERE endpoint=?").run(endpoint);
      return true;
    },
    async tick(rows:Entry[], now:number, refresh?:()=>{rows:Entry[];now:number}) {
      if (running) return;
      running = true;
      try {
        db.prepare("DELETE FROM delivered WHERE expires<=?").run(now);
        const due = reminders(rows,defaults,[]).filter(r=>r.kind==="deadline" &&
          r.at<=now && now<end(r));
        const slot = period(new Date(now).toISOString(), times.morning, times.evening);
        if (slot) {
          const kind = slot.endsWith("Morning") ? "morning" : "evening";
          const at = dailyInstant(slot.slice(0,10),times[kind]);
          if (at<=now && now-at<300000 && !answered(slot) && coach(rows,now).main) {
            due.push({key:"check-in:"+slot, group:slot, kind, at, target:at+300000,
              title:"", taskId:null});
          }
        }
        if (!due.length) return;
        let recheck = false;
        const claim = db.prepare("INSERT OR IGNORE INTO delivered VALUES(?,?,?)");
        for (const record of db.prepare("SELECT * FROM devices").all() as {endpoint:string;subscription:string;since:number}[]) {
          const subscription = JSON.parse(String(record.subscription));
          const device = validate(subscription);
          for (const alarm of due) {
            // Network waits can span a sync, a completed check-in or the end of the window.
            if (recheck && refresh) {
              ({rows,now} = refresh());
              recheck = false;
            }
            const remaining = end(alarm)-now;
            if (now<alarm.at || remaining<1000) continue;
            if (alarm.kind==="deadline" && !deadlineTarget(rows,alarm.key)) continue;
            if (alarm.kind === "morning" || alarm.kind === "evening") {
              if (!subscription.checkIns || answered(alarm.group) || !coach(rows,now).main ||
                  period(new Date(now).toISOString(),times.morning,times.evening)!==alarm.group ||
                  dailyInstant(alarm.group.slice(0,10),times[alarm.kind])!==alarm.at) continue;
            }
            // A previous send can yield to device revocation or key rotation.
            if (!stillRegistered.get(device.endpoint,record.subscription,record.since)) break;
            // The five-minute delivery window is shorter than the slot identity.
            // Retain a daily claim through even a 25-hour Tallinn day.
            const expires = alarm.kind==="deadline" ? Math.max(alarm.target,end(alarm)) : alarm.at + 2*DAY;
            if (alarm.at < Number(record.since) ||
                !claim.run(device.endpoint,alarm.key,expires).changes) continue;
            try {
              recheck = true;
              await send(device,JSON.stringify({tag:alarm.key}),Math.floor(remaining/1000));
            } catch (error) {
              const code = (error as {statusCode?:number})?.statusCode;
              if (code===404 || code===410) {
                if (stillRegistered.get(device.endpoint,record.subscription,record.since)) forget(device.endpoint);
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
