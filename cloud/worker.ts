import { createChat, type Change } from "../src/chat.ts";
import { checked, checkedTimes } from "../src/sync.ts";
import { timingSafeEqual } from "node:crypto";
import { dayKey } from "../src/calendar.ts";
import { answer } from "../src/daily.ts";
import { currentQuestion } from "../scripts/question.ts";
import { delivery, type Database } from "../scripts/push.ts";
import { createKeys, sendPush } from "./webpush.ts";

// Daymark in the owner's own Cloudflare account: the app, private sync and the chat connection.
// One Durable Object holds the planner, so saves happen one at a time.
type Row = Record<string, string | number>;
type Context = { storage: { transactionSync<T>(work: () => T): T; sql: { exec(query: string, ...values: (string | number)[]): { toArray(): Row[]; rowsWritten: number } } } };
type Env = {
  DAYMARK_KEY?: string;
  DAYMARK_CHAT_KEY?: string;
  ASSETS: { fetch(request: Request | URL): Promise<Response> };
  PLANNER: { idFromName(name: string): object; get(id: object): { fetch(request: Request): Promise<Response> } };
};
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const limit = 1_900_000; // A stored value may hold 2 MB.
const status = (code: number) => new Response(null, { status: code, headers });
const json = (body: string) => new Response(body, { headers: { ...headers, "Content-Type": "application/json" } });
const methods: Record<string, readonly string[]> = {
  "/api/tasks": ["GET", "PUT"], "/api/schedule": ["PUT"], "/api/device/list": ["GET"],
  "/api/push": ["GET", "PUT", "DELETE"],
  "/api/question": ["POST", "PUT"], "/api/question/current": ["GET"], "/api/question/status": ["POST"],
  "/api/device/invite": ["POST"], "/api/device/revoke": ["POST"], "/api/device/pair": ["POST"],
};
const strong = (key?: string) => !!key && /^[a-f0-9]{64}$/.test(key);

const bearer = (request: Request) => /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get("Authorization") ?? "")?.[1];
const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));

// Compare digests, so timing says nothing about the key.
async function authorized(request: Request, key: string) {
  const [a, b] = await Promise.all([digest(request.headers.get("Authorization") ?? ""), digest("Bearer " + key)]);
  return a.reduce((difference, byte, i) => difference | (byte ^ b[i]), 0) === 0;
}

export default {
  async fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url);
    // The offline check needs both addresses to return the same file without a redirect.
    if (pathname === "/") return env.ASSETS.fetch(new URL("/index.html", request.url));
    const chat = pathname === "/mcp";
    if (!chat && !Object.hasOwn(methods, pathname))
      return status(404);
    if (!strong(env.DAYMARK_KEY) || (chat && (!strong(env.DAYMARK_CHAT_KEY) || env.DAYMARK_CHAT_KEY === env.DAYMARK_KEY)))
      return status(503);
    // The planner checks the owner key and paired devices. Pairing itself needs only a one-time code.
    if (chat ? !await authorized(request, env.DAYMARK_CHAT_KEY!) : pathname !== "/api/device/pair" && !bearer(request)) return status(401);
    return env.PLANNER.get(env.PLANNER.idFromName("owner")).fetch(request);
  },
  // Runs every minute. The address below exists only inside this Worker.
  async scheduled(_event: unknown, env: Env) {
    if (strong(env.DAYMARK_KEY)) await env.PLANNER.get(env.PLANNER.idFromName("owner")).fetch(new Request("https://planner/alerts"));
  },
};

export class Planner {
  storage: Context["storage"];
  sql: Context["storage"]["sql"];
  answer: ReturnType<typeof createChat>;
  key: string;
  current: { morning: string; evening: string };
  push: ReturnType<typeof delivery>;
  constructor(context: Context, env: Env) {
    this.key = env.DAYMARK_KEY ?? "";
    this.storage = context.storage;
    this.sql = context.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS planner(id INTEGER PRIMARY KEY, version INTEGER, rows TEXT);
      INSERT OR IGNORE INTO planner VALUES(1,0,'[]');
      CREATE TABLE IF NOT EXISTS schedule(id INTEGER PRIMARY KEY, morning TEXT, evening TEXT, revision INTEGER);
      INSERT OR IGNORE INTO schedule VALUES(1,'08:30','20:30',0);
      CREATE TABLE IF NOT EXISTS device_tokens(id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, label TEXT, created_at INTEGER, revoked_at INTEGER);
      CREATE TABLE IF NOT EXISTS pairing_codes(code_hash TEXT PRIMARY KEY, expires_at INTEGER);
      CREATE TABLE IF NOT EXISTS answered_slots(slot TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS question_receipts(receipt TEXT PRIMARY KEY, slot TEXT UNIQUE, task_id TEXT, revision INTEGER);
      CREATE TABLE IF NOT EXISTS push_keys(id INTEGER PRIMARY KEY, public TEXT, private TEXT, contact TEXT);
      CREATE TABLE IF NOT EXISTS changes(token TEXT PRIMARY KEY, expires INTEGER, change TEXT);`);
    const { morning, evening } = this.times();
    this.current = { morning, evening };
    const database: Database = {
      exec: query => this.sql.exec(query),
      prepare: query => ({
        run: (...values) => {
          const result = this.sql.exec(query, ...values);
          result.toArray();
          return { changes: result.rowsWritten };
        },
        get: (...values) => this.sql.exec(query, ...values).toArray()[0],
        all: (...values) => this.sql.exec(query, ...values).toArray(),
      }),
    };
    this.push = delivery(database, async (device, body, ttl) => {
      const keys = this.pushKeys()!;
      await sendPush(device, body, ttl, keys.contact, keys);
    }, this.current, slot => this.answered(slot));
    this.answer = createChat({
      load: async () => {
        const { version, rows } = this.read();
        return { version, rows: checked(JSON.parse(rows)) };
      },
      save: async (version, rows) => this.write(version, JSON.stringify(rows)),
      recall: async token => {
        const [found] = this.sql.exec("SELECT change FROM changes WHERE token=?", token).toArray();
        return found && JSON.parse(String(found.change)) as Change;
      },
      keep: async (token, change) => {
        this.sql.exec("DELETE FROM changes WHERE expires<?", Date.now());
        this.sql.exec("INSERT OR REPLACE INTO changes VALUES(?,?,?)", token, change.expires, JSON.stringify(change));
      },
    });
  }
  read() {
    const [row] = this.sql.exec("SELECT version,rows FROM planner WHERE id=1").toArray();
    return { version: Number(row.version), rows: String(row.rows) };
  }
  write(version: number, rows: string) {
    if (new TextEncoder().encode(rows).length > limit) throw Error("The planner is full. Nothing was saved.");
    return this.sql.exec("UPDATE planner SET version=version+1,rows=? WHERE id=1 AND version=? RETURNING version", rows, version).toArray().length === 1;
  }
  times() {
    return checkedTimes(this.sql.exec("SELECT morning,evening,revision FROM schedule WHERE id=1").toArray()[0]);
  }
  pushKeys() {
    const [row] = this.sql.exec("SELECT public,private,contact FROM push_keys WHERE id=1").toArray();
    return row && { publicKey: String(row.public), privateKey: String(row.private), contact: String(row.contact) };
  }
  async alerts() {
    const now = () => ({ rows: checked(JSON.parse(this.read().rows)), now: Date.now() });
    const { rows, now: time } = now();
    await this.push.tick(rows, time, now);
  }
  answered(slot: string) {
    return this.sql.exec("SELECT 1 FROM answered_slots WHERE slot=?", slot).toArray().length === 1;
  }
  // The same rules as scripts/private.ts.
  question(pathname: string, method: string, body: string) {
    const { version, rows: saved } = this.read();
    const rows = checked(JSON.parse(saved));
    if (pathname === "/api/question/status") {
      if (!/^[a-f0-9]{64}$/.test(body)) return status(400);
      const [found] = this.sql.exec("SELECT slot,task_id,revision FROM question_receipts WHERE receipt=?", body).toArray();
      if (!found) return status(404);
      const task = rows.find(row => row.id === found.task_id);
      return task?.revision === found.revision ? json(JSON.stringify({ slot: found.slot, task })) : status(409);
    }
    const card = currentQuestion(rows, new Date(), this.key, this.current);
    if (!card || this.answered(card.slot)) return status(method === "GET" ? 204 : 409);
    if (method === "GET") return json(JSON.stringify({ slot: card.slot, task: card.task, token: card.token }));
    if (method === "POST") {
      const change = card.preview(body);
      return json(JSON.stringify({ change, receipt: card.receipt(change), task: card.task, slot: card.slot }));
    }
    const { change, receipt } = JSON.parse(body), bytes = new TextEncoder();
    if (typeof receipt !== "string" || !/^[a-f0-9]{64}$/.test(receipt) ||
        !timingSafeEqual(bytes.encode(receipt), bytes.encode(card.receipt(change)))) return status(409);
    const next = answer(rows, change), task = next.find(row => row.id === change.id)!;
    if (!this.write(version, JSON.stringify(next))) return status(409);
    this.sql.exec("INSERT INTO answered_slots VALUES(?)", card.slot);
    this.sql.exec("INSERT INTO question_receipts VALUES(?,?,?,?)", receipt, card.slot, task.id, task.revision);
    this.sql.exec("DELETE FROM question_receipts WHERE rowid NOT IN (SELECT rowid FROM question_receipts ORDER BY rowid DESC LIMIT 2)");
    return json(JSON.stringify({ version: version + 1, task }));
  }
  planner() {
    const { version, rows } = this.read();
    const day = dayKey(new Date().toISOString());
    const confirmed = [day + " Morning", day + " Evening"].filter(slot => this.answered(slot));
    return json('{"version":' + version + ',"rows":' + rows + ',"shared":' + JSON.stringify(this.times()) +
      (confirmed.length ? ',"confirmed":' + JSON.stringify(confirmed) : "") + "}");
  }
  // The owner key may do everything. A paired device may only sync.
  async caller(request: Request, pathname: string) {
    if (await authorized(request, this.key)) return "owner";
    const token = bearer(request);
    if (!token || pathname.startsWith("/api/device/")) return;
    const [device] = this.sql.exec("SELECT id FROM device_tokens WHERE token_hash=? AND revoked_at IS NULL", hex(await digest(token))).toArray();
    return device && String(device.id);
  }
  // The same rules as scripts/private.ts. Codes and tokens are stored only as hashes.
  async device(action: string, body: string) {
    const now = Date.now();
    if (action === "invite") {
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // No 0, O, 1 or I.
      const code = Array.from(random(8), byte => alphabet[byte % alphabet.length]).join("");
      const hash = hex(await digest(code)), expiresAt = now + 10 * 60_000;
      this.sql.exec("DELETE FROM pairing_codes WHERE expires_at<=?", now);
      this.sql.exec("INSERT INTO pairing_codes VALUES(?,?)", hash, expiresAt);
      return json(JSON.stringify({ code, expiresAt }));
    }
    const { id, code, label = "New device" } = JSON.parse(body);
    if (action === "revoke") {
      if (typeof id !== "string" || !/^device:[a-f0-9]{16}$/.test(id)) return status(400);
      if (!this.sql.exec("UPDATE device_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL RETURNING id", now, id).toArray().length) return status(404);
      this.push.revoke(id);
      return status(204);
    }
    if (typeof code !== "string" || !/^[A-Z2-9]{8}$/.test(code) || typeof label !== "string" || label.length > 80) return status(400);
    const token = hex(random(32)), created = "device:" + hex(random(8));
    const [codeHash, tokenHash] = [hex(await digest(code)), hex(await digest(token))];
    if (!this.sql.exec("DELETE FROM pairing_codes WHERE code_hash=? AND expires_at>? RETURNING code_hash", codeHash, now).toArray().length) return status(401);
    this.sql.exec("INSERT INTO device_tokens VALUES(?,?,?,?,NULL)", created, tokenHash, label, now);
    return json(JSON.stringify({ token, id: created, createdAt: now }));
  }
  async fetch(request: Request) {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/alerts") { // Only the schedule can reach this. The Worker refuses it from outside.
      await this.alerts();
      return status(204);
    }
    const chat = pathname === "/mcp"; // The Worker has already checked the chat key.
    if (!chat && pathname !== "/api/device/pair" && !await this.caller(request, pathname)) return status(401);
    if (!(chat ? ["POST"] : methods[pathname]).includes(request.method)) return status(405);
    if (pathname === "/api/device/list")
      return json(JSON.stringify({ devices: this.sql.exec("SELECT id,label,created_at,revoked_at FROM device_tokens ORDER BY created_at DESC").toArray() }));
    if (pathname === "/api/push" && request.method === "GET") {
      // Created once and kept, because browsers tie each subscription to this key.
      if (!this.pushKeys()) {
        const { publicKey, privateKey } = await createKeys();
        this.sql.exec("INSERT OR IGNORE INTO push_keys VALUES(1,?,?,?)", publicKey, privateKey, origin);
      }
      return json(JSON.stringify({ publicKey: this.pushKeys()!.publicKey, times: this.current }));
    }
    if (pathname === "/api/question/current") return this.question(pathname, "GET", "");
    if (request.method === "GET") return this.planner();
    const max = pathname === "/api/tasks" ? limit + 100 : chat ? 65_536 : pathname === "/api/push" || pathname.startsWith("/api/question") ? 8192 : 512;
    if (Number(request.headers.get("Content-Length")) > max) return status(413);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > max) return status(413);
    const body = new TextDecoder().decode(bytes);
    if (chat) {
      const answer = await this.answer(body);
      return answer ? json(JSON.stringify(answer)) : status(202);
    }
    // Authorization is checked once more after the body arrives. A device may be
    // revoked while a slow client is uploading; no request that started before
    // revocation may still change planner state.
    if (pathname !== "/api/device/pair" && !await this.caller(request, pathname)) return status(401);
    try {
      if (pathname.startsWith("/api/device/")) return await this.device(pathname.slice(12), body);
      if (pathname.startsWith("/api/question")) {
        // A confirmation is saved completely or not at all.
        return this.storage.transactionSync(() => this.question(pathname, request.method, body));
      }
      if (pathname === "/api/push") {
        const device = JSON.parse(body), caller = await this.caller(request, pathname);
        if (!caller) return status(401); // Revoked while sending.
        if (request.method === "PUT" && !this.pushKeys()) return status(409); // The browser must fetch the key first.
        const changed = request.method === "PUT" ? this.push.register(device, Date.now(), caller) : this.push.remove(device, caller);
        return status(changed ? 204 : 403);
      }
      if (pathname === "/api/schedule") {
        const { morning, evening, revision } = checkedTimes(JSON.parse(body));
        const saved = this.sql.exec("UPDATE schedule SET morning=?,evening=?,revision=revision+1 WHERE id=1 AND revision=? RETURNING revision",
          morning, evening, revision).toArray();
        if (!saved.length) return status(409);
        Object.assign(this.current, { morning, evening });
        return json(JSON.stringify(this.times()));
      }
      const { version, rows } = JSON.parse(body);
      if (!Number.isSafeInteger(version)) return status(400);
      const next = new Map(checked(rows).map(row => [row.id, row]));
      const current = this.read();
      if (current.version !== version) return status(409);
      // The same rules as scripts/private.ts: nothing disappears, goes back or changes silently.
      for (const old of checked(JSON.parse(current.rows))) {
        const row = next.get(old.id);
        if (!row || row.event !== old.event || row.revision < old.revision ||
            (row.revision === old.revision && JSON.stringify(row) !== JSON.stringify(old))) return status(409);
      }
      return this.write(version, JSON.stringify(rows)) ? this.planner() : status(409);
    } catch { return status(400); }
  }
}
