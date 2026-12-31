import { currentQuestion, schedule } from "./question.ts";
import { delivery } from "./push.ts";
import * as webpush from "web-push";
import { createServer } from "node:http";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { extname } from "node:path";
import { dayKey } from "../src/calendar.ts";
import { answer } from "../src/daily.ts";
import { checked, checkedTimes } from "../src/sync.ts";

const key = process.env.DAYMARK_KEY;
if (!key || !/^[a-f0-9]{64}$/.test(key)) throw Error("Set DAYMARK_KEY to 32 random bytes in lowercase hex.");
const questionKey = process.env.DAYMARK_QUESTION_KEY;
if (questionKey && (questionKey === key || !/^[a-f0-9]{64}$/.test(questionKey)))
  throw Error("Use a separate 32-byte random question key in lowercase hex.");
const dataKeyText = process.env.DAYMARK_DATA_KEY;
if (dataKeyText && !/^[a-f0-9]{64}$/.test(dataKeyText))
  throw Error("DAYMARK_DATA_KEY must be 32 random bytes in lowercase hex.");
const dataKey = dataKeyText ? Buffer.from(dataKeyText,"hex") : null;
const times = schedule(process.env.DAYMARK_MORNING, process.env.DAYMARK_EVENING);
process.umask(0o077);
const db = new DatabaseSync(process.env.DAYMARK_DB || "daymark.sqlite");
db.exec("CREATE TABLE IF NOT EXISTS planner (id INTEGER PRIMARY KEY, version INTEGER, rows TEXT); INSERT OR IGNORE INTO planner VALUES(1,0,'[]')");
db.exec("CREATE TABLE IF NOT EXISTS schedule (id INTEGER PRIMARY KEY, morning TEXT, evening TEXT, revision INTEGER)");
db.prepare("INSERT OR IGNORE INTO schedule VALUES(1,?,?,0)").run(times.morning,times.evening);
const readTimes = db.prepare("SELECT morning,evening,revision FROM schedule WHERE id=1");
const writeTimes = db.prepare("UPDATE schedule SET morning=?,evening=?,revision=revision+1 WHERE id=1 AND revision=?");
const initial = checkedTimes(readTimes.get());
Object.assign(times,schedule(initial.morning,initial.evening));
const read = db.prepare("SELECT version, rows FROM planner WHERE id=1");
const write = db.prepare("UPDATE planner SET version=version+1,rows=? WHERE id=1 AND version=? RETURNING version,rows");
function decryptRows(raw:string) {
  if (!raw.startsWith("daymark1:")) return raw;
  if (!dataKey) throw Error("Missing data key");
  const [,ivHex,tagHex,cipherHex] = raw.split(":");
  if (!ivHex || !tagHex || !cipherHex) throw Error("Invalid encrypted planner data");
  const decipher = createDecipheriv("aes-256-gcm",dataKey,Buffer.from(ivHex,"hex"));
  decipher.setAuthTag(Buffer.from(tagHex,"hex"));
  return Buffer.concat([decipher.update(Buffer.from(cipherHex,"hex")),decipher.final()]).toString();
}
function encryptRows(plain:string) {
  if (!dataKey) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",dataKey,iv);
  const encrypted = Buffer.concat([cipher.update(plain,"utf8"),cipher.final()]);
  return ["daymark1",iv.toString("hex"),cipher.getAuthTag().toString("hex"),encrypted.toString("hex")].join(":");
}
function plannerSnapshot() {
  const current = read.get() as {version:number; rows:string};
  return {...current,rows:decryptRows(String(current.rows))};
}
// Stop now instead of refusing every request later. Then encrypt tasks saved before the key was set.
try { plannerSnapshot(); }
catch { throw Error("The planner is encrypted with another key. Set the original DAYMARK_DATA_KEY."); }
if (dataKey) {
  const {rows} = read.get() as {rows:string};
  if (!rows.startsWith("daymark1:")) {
    db.prepare("UPDATE planner SET rows=? WHERE id=1").run(encryptRows(rows));
    db.exec("VACUUM"); // Removes the readable copy left in free pages.
  }
}
db.exec("CREATE TABLE IF NOT EXISTS answered_slots (slot TEXT PRIMARY KEY)");
const answered = db.prepare("SELECT 1 FROM answered_slots WHERE slot=?");
const claim = db.prepare("INSERT OR IGNORE INTO answered_slots VALUES(?)");
// Only the two latest successful confirmations need a recovery record.
db.exec("CREATE TABLE IF NOT EXISTS question_receipts (receipt TEXT PRIMARY KEY, slot TEXT UNIQUE, task_id TEXT, revision INTEGER)");
const recordReceipt = db.prepare("INSERT INTO question_receipts VALUES(?,?,?,?)");
const findReceipt = db.prepare("SELECT slot,task_id,revision FROM question_receipts WHERE receipt=?");
const trimReceipts = db.prepare("DELETE FROM question_receipts WHERE rowid NOT IN (SELECT rowid FROM question_receipts ORDER BY rowid DESC LIMIT 2)");
// Device tokens are revocable and only their hashes are stored. Pairing codes are short-lived
// and single-use; they are never written to the database in plaintext.
db.exec("CREATE TABLE IF NOT EXISTS device_tokens (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, label TEXT, created_at INTEGER, revoked_at INTEGER)");
db.exec("CREATE TABLE IF NOT EXISTS pairing_codes (code_hash TEXT PRIMARY KEY, expires_at INTEGER, used_at INTEGER)");
const deviceByHash = db.prepare("SELECT id,revoked_at FROM device_tokens WHERE token_hash=?");
const deviceList = db.prepare("SELECT id,label,created_at,revoked_at FROM device_tokens ORDER BY created_at DESC");
const addDevice = db.prepare("INSERT INTO device_tokens(id,token_hash,label,created_at,revoked_at) VALUES(?,?,?,?,NULL)");
const revokeDevice = db.prepare("UPDATE device_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL");
const addPairing = db.prepare("INSERT INTO pairing_codes(code_hash,expires_at,used_at) VALUES(?,?,NULL)");
const findPairing = db.prepare("SELECT expires_at,used_at FROM pairing_codes WHERE code_hash=?");
const consumePairing = db.prepare("UPDATE pairing_codes SET used_at=? WHERE code_hash=? AND used_at IS NULL AND expires_at>?");
const hash = (value:string) => createHash("sha256").update(value).digest("hex");
const bearer = (req: import("node:http").IncomingMessage) => {
  const value = req.headers.authorization;
  return typeof value === "string" && /^Bearer [0-9a-f]{64}$/.test(value) ? value.slice(7) : null;
};
function authorize(req: import("node:http").IncomingMessage, ownerOnly = false) {
  const token = bearer(req);
  if (!token) return null;
  if (timingSafeEqual(Buffer.from(token), Buffer.from(key))) return { owner: true, id: "owner" };
  if (ownerOnly) return null;
  const device = deviceByHash.get(hash(token)) as {id:string; revoked_at:number|null} | undefined;
  return device && device.revoked_at === null ? { owner: false, id: device.id } : null;
}
const files = new Set(readdirSync("dist", {recursive:true, encoding:"utf8"}));
const types = {".html":"text/html", ".js":"text/javascript", ".css":"text/css",
  ".svg":"image/svg+xml", ".png":"image/png", ".webmanifest":"application/manifest+json"};
const publicKey = process.env.DAYMARK_PUSH_PUBLIC;
const privateKey = process.env.DAYMARK_PUSH_PRIVATE;
const contact = process.env.DAYMARK_PUSH_CONTACT;
const push = publicKey && privateKey && contact ? delivery(db, (device, body, TTL) =>
  webpush.sendNotification(device, body, {TTL, timeout:8000}),times,slot=>!!answered.get(slot)) : null;
if (push) {
  // Covers devices revoked while push was switched off.
  for (const {id,revoked_at} of deviceList.all()) if (revoked_at !== null) push.revoke(String(id));
  webpush.setVapidDetails(contact!,publicKey!,privateKey!);
  const snapshot = () => ({rows:checked(JSON.parse(String(plannerSnapshot().rows))),now:Date.now()});
  setInterval(() => {
    const {rows,now} = snapshot();
    void push.tick(rows,now,snapshot)
      .catch(() => console.warn("Reminder delivery unavailable"));
  },30000).unref();
}
createServer(async (req,res) => {
  const fail = (status:number) => { res.writeHead(status); res.end(); };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  // The page holds the sync key while open. Allow only its own files and server, and no framing.
  res.setHeader("Content-Security-Policy","default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  res.setHeader("Referrer-Policy","no-referrer");
  if (req.url === "/healthz") {
    if (req.method !== "GET") { res.writeHead(405); res.end(); return; }
    res.writeHead(200, {"Content-Type":"text/plain; charset=utf-8"});
    res.end("ok");
    return;
  }
  try {
    const pairing = req.url === "/api/device/pair";
    const invite = req.url === "/api/device/invite";
    const revoke = req.url === "/api/device/revoke";
    const devices = req.url === "/api/device/list";
    if (devices) {
      if (!authorize(req,true) || req.method !== "GET") return fail(req.method === "GET" ? 401 : 405);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({devices:deviceList.all()}));
      return;
    }
    if (invite || revoke) {
      if (!authorize(req,true)) return fail(401);
      if (req.method !== "POST") return fail(405);
      const parts = [];
      let bytes = 0;
      for await (const chunk of req) { bytes += chunk.length; if (bytes > 2048) return fail(413); parts.push(chunk); }
      const body = Buffer.concat(parts).toString();
      if (invite) {
        const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Avoid 0/O/1/I so a code is easy to read aloud.
        const code = Array.from(randomBytes(8), byte => alphabet[byte % alphabet.length]).join("");
        const expiresAt = Date.now() + 10 * 60_000;
        addPairing.run(hash(code), expiresAt);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ code, expiresAt }));
      } else {
        let value: unknown;
        try { value = JSON.parse(body); } catch { return fail(400); }
        const id = (value as {id?:unknown})?.id;
        if (typeof id !== "string" || !/^device:[a-f0-9]{16}$/.test(id)) return fail(400);
        if (!revokeDevice.run(Date.now(), id).changes) return fail(404);
        push?.revoke(id);
        return fail(204);
      }
      return;
    }
    if (pairing) {
      if (req.method !== "POST") return fail(405);
      const parts = [];
      let bytes = 0;
      for await (const chunk of req) { bytes += chunk.length; if (bytes > 2048) return fail(413); parts.push(chunk); }
      let value: unknown;
      try { value = JSON.parse(Buffer.concat(parts).toString()); } catch { return fail(400); }
      const code = (value as {code?:unknown})?.code;
      const label = (value as {label?:unknown})?.label;
      if (typeof code !== "string" || !/^[A-Z2-9]{8}$/.test(code) ||
          (label !== undefined && (typeof label !== "string" || label.length > 80))) return fail(400);
      const now = Date.now();
      const row = findPairing.get(hash(code)) as {expires_at:number; used_at:number|null} | undefined;
      if (!row || row.used_at !== null || row.expires_at <= now || !consumePairing.run(now,hash(code),now).changes)
        return fail(401);
      const token = randomBytes(32).toString("hex");
      const id = "device:" + randomBytes(8).toString("hex");
      addDevice.run(id,hash(token),typeof label === "string" ? label : "New device",now);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ token, id, createdAt: now }));
      return;
    }
    const status = req.url === "/api/question/status";
    const ownerCard = req.url === "/api/question/current";
    if (questionKey && (req.url === "/api/question" || status || ownerCard)) {
      const reading = req.url === "/api/question" && req.method === "GET";
      if (reading ? req.headers.authorization !== "Bearer " + questionKey : !authorize(req)) return fail(401);
      if (ownerCard && req.method !== "GET") return fail(405);
      if (status && req.method !== "POST") return fail(405);
      if (!reading && !ownerCard && req.method !== "POST" && req.method !== "PUT") return fail(405);
      const parts = [];
      if (!reading && !ownerCard) {
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 8192) return fail(413);
          parts.push(chunk);
        }
      }
      if (!reading && !authorize(req)) return fail(401); // Revoked while sending.
      const current = plannerSnapshot();
      const rows = checked(JSON.parse(String(current.rows)));
      const body = Buffer.concat(parts).toString();
      if (status) {
        if (!/^[a-f0-9]{64}$/.test(body)) return fail(400);
        const saved = findReceipt.get(body);
        if (!saved) return fail(404);
        const task = rows.find(row=>row.id === saved.task_id);
        if (!task || task.revision !== saved.revision) return fail(409);
        res.setHeader("Content-Type","application/json");
        res.end(JSON.stringify({slot:saved.slot,task}));
        return;
      }
      const card = currentQuestion(rows,new Date(),key,times);
      if (!card || answered.get(card.slot)) return fail(reading || ownerCard ? 204 : 409);
      res.setHeader("Content-Type","application/json");
      if (ownerCard) {
        res.end(JSON.stringify({slot:card.slot,task:card.task,token:card.token}));
      } else if (reading) {
        res.end(JSON.stringify({prompt:card.prompt}));
      } else if (req.method === "POST") {
        const change = card.preview(body);
        res.end(JSON.stringify({change,receipt:card.receipt(change),task:card.task,slot:card.slot}));
      } else {
        const {change,receipt} = JSON.parse(body);
        if (typeof receipt !== "string" || !/^[a-f0-9]{64}$/.test(receipt) ||
            !timingSafeEqual(Buffer.from(receipt),Buffer.from(card.receipt(change)))) return fail(409);
        const next = answer(rows,change);
        const encoded = JSON.stringify(next);
        if (Buffer.byteLength(encoded)>1999900) return fail(413);
        db.exec("BEGIN IMMEDIATE");
        try {
          if (!claim.run(card.slot).changes || !write.get(encryptRows(encoded),current.version)) return fail(409);
          const verified = plannerSnapshot();
          if (verified.rows !== encoded) return fail(409);
          const task = next.find(t=>t.id===change.id)!;
          recordReceipt.run(receipt,card.slot,task.id,task.revision);
          trimReceipts.run();
          db.exec("COMMIT");
          res.end(JSON.stringify({version:verified.version,task}));
        } finally {
          if (db.isTransaction) db.exec("ROLLBACK");
        }
      }
      return;
    }
    const checkIn = req.url === "/api/check-in";
    const device = req.url === "/api/push";
    const timing = req.url === "/api/schedule";
    if (!timing && !device && !checkIn && req.url !== "/api/tasks") {
      const file = req.url === "/" ? "index.html" : req.url!.slice(1);
      const type = types[extname(file) as keyof typeof types];
      if (!files.has(file) || !type || req.method !== "GET") return fail(404);
      res.setHeader("Content-Type",type);
      res.end(readFileSync("dist/" + file));
      return;
    }
    if (!authorize(req)) return fail(401);
    if (timing) {
      if (req.method!=="PUT") return fail(405);
      const parts = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes>512) return fail(413);
        parts.push(chunk);
      }
      if (!authorize(req)) return fail(401); // Revoked while sending.
      const {morning,evening,revision} = checkedTimes(JSON.parse(Buffer.concat(parts).toString()));
      if (!writeTimes.run(morning,evening,revision).changes) return fail(409);
      const saved = checkedTimes(readTimes.get());
      if (saved.morning!==morning || saved.evening!==evening || saved.revision!==revision+1) return fail(409);
      // The push runner and question endpoint both reference this object.
      Object.assign(times,{morning,evening});
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify(saved));
      return;
    }
    if (device) {
      if (!push) return fail(503);
      if (req.method === "GET") {
        res.setHeader("Content-Type","application/json");
        res.end(JSON.stringify({publicKey,times}));
        return;
      }
      if (!["PUT","DELETE"].includes(req.method || "")) return fail(405);
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size>8192) return fail(413);
        parts.push(chunk);
      }
      const sub = JSON.parse(Buffer.concat(parts).toString());
      const caller = authorize(req); // The device may have been revoked while sending.
      if (!caller) return fail(401);
      const changed = req.method === "PUT" ? push.register(sub,Date.now(),caller.id) : push.remove(sub,caller.id);
      return fail(changed ? 204 : 403);
    }
    let result;
    if (checkIn) {
      if (req.method !== "POST") return fail(405);
      const parts = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 8192) return fail(413);
        parts.push(chunk);
      }
      if (!authorize(req)) return fail(401); // Revoked while sending.
      const change = JSON.parse(Buffer.concat(parts).toString());
      const current = plannerSnapshot();
      const rows = checked(JSON.parse(String(current.rows)));
      const task = rows.find(t => t.id === change.id);
      if (!task || task.revision !== change.expectedRevision || task.done) return fail(409);
      const next = answer(rows, change);
      const encoded = JSON.stringify(next);
      if (Buffer.byteLength(encoded) > 1999900) return fail(413);
      if (!write.get(encryptRows(encoded), current.version)) return fail(409);
      const verified = plannerSnapshot();
      if (verified.rows !== encoded) return fail(409);
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({version:verified.version, task:next.find(t=>t.id===change.id)}));
      return;
    }
    if (req.method === "GET") result = plannerSnapshot();
    else if (req.method === "PUT") {
      const buffers = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2000000) return fail(413);
        buffers.push(chunk);
      }
      if (!authorize(req)) return fail(401); // Revoked while sending.
      const {version,rows} = JSON.parse(Buffer.concat(buffers).toString());
      if (!Number.isSafeInteger(version)) return fail(400);
      const next = new Map(checked(rows).map(t=>[t.id,t]));
      const current = plannerSnapshot();
      if (version !== current.version) return fail(409);
      for (const old of JSON.parse(String(current.rows))) {
        const row = next.get(old.id);
        if (!row || row.event !== old.event || row.revision < old.revision ||
            (row.revision === old.revision && JSON.stringify(old)!==JSON.stringify(row))) return fail(409);
      }
      result = write.get(encryptRows(JSON.stringify(rows)),version);
    } else return fail(405);
    if (!result) return fail(409);
    res.setHeader("Content-Type","application/json");
    const day = dayKey(new Date().toISOString());
    const confirmed = [day+" Morning",day+" Evening"].filter(slot=>answered.get(slot));
    res.end(JSON.stringify({version:result.version,rows:JSON.parse(decryptRows(String(result.rows))),
      shared:readTimes.get(),confirmed:confirmed.length ? confirmed : undefined}));
  } catch { fail(400); }
}).listen(Number(process.env.PORT || 4188),process.env.DAYMARK_HOST || "127.0.0.1");
