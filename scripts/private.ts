import { currentQuestion, schedule } from "./question.ts";
import { delivery } from "./push.ts";
import * as webpush from "web-push";
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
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
db.exec("CREATE TABLE IF NOT EXISTS answered_slots (slot TEXT PRIMARY KEY)");
const answered = db.prepare("SELECT 1 FROM answered_slots WHERE slot=?");
const claim = db.prepare("INSERT OR IGNORE INTO answered_slots VALUES(?)");
// Only the two latest successful confirmations need a recovery record.
db.exec("CREATE TABLE IF NOT EXISTS question_receipts (receipt TEXT PRIMARY KEY, slot TEXT UNIQUE, task_id TEXT, revision INTEGER)");
const recordReceipt = db.prepare("INSERT INTO question_receipts VALUES(?,?,?,?)");
const findReceipt = db.prepare("SELECT slot,task_id,revision FROM question_receipts WHERE receipt=?");
const trimReceipts = db.prepare("DELETE FROM question_receipts WHERE rowid NOT IN (SELECT rowid FROM question_receipts ORDER BY rowid DESC LIMIT 2)");
const files = new Set(readdirSync("dist", {recursive:true, encoding:"utf8"}));
const types = {".html":"text/html", ".js":"text/javascript", ".css":"text/css",
  ".svg":"image/svg+xml", ".png":"image/png", ".webmanifest":"application/manifest+json"};
const expected = Buffer.from("Bearer " + key);
const publicKey = process.env.DAYMARK_PUSH_PUBLIC;
const privateKey = process.env.DAYMARK_PUSH_PRIVATE;
const contact = process.env.DAYMARK_PUSH_CONTACT;
const push = publicKey && privateKey && contact ? delivery(db, (device, body, TTL) =>
  webpush.sendNotification(device, body, {TTL, timeout:8000}),times,slot=>!!answered.get(slot)) : null;
if (push) {
  webpush.setVapidDetails(contact!,publicKey!,privateKey!);
  const snapshot = () => ({rows:checked(JSON.parse(String(read.get()!.rows))),now:Date.now()});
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
  try {
    const status = req.url === "/api/question/status";
    const ownerCard = req.url === "/api/question/current";
    if (questionKey && (req.url === "/api/question" || status || ownerCard)) {
      const reading = req.url === "/api/question" && req.method === "GET";
      const required = reading ? Buffer.from("Bearer " + questionKey) : expected;
      const supplied = Buffer.from(req.headers.authorization || "");
      if (supplied.length !== required.length || !timingSafeEqual(supplied,required)) return fail(401);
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
      const current = read.get()!;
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
          if (!claim.run(card.slot).changes || !write.get(encoded,current.version)) return fail(409);
          const verified = read.get()!;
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
    const token = Buffer.from(req.headers.authorization || "");
    if (token.length !== expected.length || !timingSafeEqual(token, expected)) return fail(401);
    if (timing) {
      if (req.method!=="PUT") return fail(405);
      const parts = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes>512) return fail(413);
        parts.push(chunk);
      }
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
      if (req.method === "PUT") push.register(sub,Date.now());
      else push.remove(sub.endpoint);
      return fail(204);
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
      const change = JSON.parse(Buffer.concat(parts).toString());
      const current = read.get()!;
      const rows = checked(JSON.parse(String(current.rows)));
      const task = rows.find(t => t.id === change.id);
      if (!task || task.revision !== change.expectedRevision || task.done) return fail(409);
      const next = answer(rows, change);
      const encoded = JSON.stringify(next);
      if (Buffer.byteLength(encoded) > 1999900) return fail(413);
      if (!write.get(encoded, current.version)) return fail(409);
      const verified = read.get()!;
      if (verified.rows !== encoded) return fail(409);
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({version:verified.version, task:next.find(t=>t.id===change.id)}));
      return;
    }
    if (req.method === "GET") result = read.get();
    else if (req.method === "PUT") {
      const buffers = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2000000) return fail(413);
        buffers.push(chunk);
      }
      const {version,rows} = JSON.parse(Buffer.concat(buffers).toString());
      if (!Number.isSafeInteger(version)) return fail(400);
      const next = new Map(checked(rows).map(t=>[t.id,t]));
      const current = read.get()!;
      if (version !== current.version) return fail(409);
      for (const old of JSON.parse(String(current.rows))) {
        const row = next.get(old.id);
        if (!row || row.event !== old.event || row.revision < old.revision ||
            (row.revision === old.revision && JSON.stringify(old)!==JSON.stringify(row))) return fail(409);
      }
      result = write.get(JSON.stringify(rows),version);
    } else return fail(405);
    if (!result) return fail(409);
    res.setHeader("Content-Type","application/json");
    const day = dayKey(new Date().toISOString());
    const confirmed = [day+" Morning",day+" Evening"].filter(slot=>answered.get(slot));
    res.end(JSON.stringify({version:result.version,rows:JSON.parse(String(result.rows)),
      shared:readTimes.get(),confirmed:confirmed.length ? confirmed : undefined}));
  } catch { fail(400); }
}).listen(Number(process.env.PORT || 4188),"127.0.0.1");
