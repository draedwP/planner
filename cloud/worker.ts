import { createChat, type Change } from "../src/chat.ts";
import { checked, checkedTimes } from "../src/sync.ts";

// Daymark in the owner's own Cloudflare account: the app, private sync and the chat connection.
// One Durable Object holds the planner, so saves happen one at a time.
type Row = Record<string, string | number>;
type Context = { storage: { sql: { exec(query: string, ...values: (string | number)[]): { toArray(): Row[] } } } };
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
const strong = (key?: string) => !!key && /^[a-f0-9]{64}$/.test(key);

// Compare digests, so timing says nothing about the key.
async function authorized(request: Request, key: string) {
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(request.headers.get("Authorization") ?? ""), digest("Bearer " + key)]);
  return a.reduce((difference, byte, i) => difference | (byte ^ b[i]), 0) === 0;
}

export default {
  async fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url);
    // The offline check needs both addresses to return the same file without a redirect.
    if (pathname === "/") return env.ASSETS.fetch(new URL("/index.html", request.url));
    const chat = pathname === "/mcp";
    if (!chat && pathname !== "/api/tasks" && pathname !== "/api/schedule")
      return status(pathname === "/api/push" ? 503 : 404); // Closed-app push is not available here.
    if (!strong(env.DAYMARK_KEY) || (chat && (!strong(env.DAYMARK_CHAT_KEY) || env.DAYMARK_CHAT_KEY === env.DAYMARK_KEY)))
      return status(503);
    if (!await authorized(request, chat ? env.DAYMARK_CHAT_KEY! : env.DAYMARK_KEY!)) return status(401);
    return env.PLANNER.get(env.PLANNER.idFromName("owner")).fetch(request);
  },
};

export class Planner {
  sql: Context["storage"]["sql"];
  answer: ReturnType<typeof createChat>;
  constructor(context: Context) {
    this.sql = context.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS planner(id INTEGER PRIMARY KEY, version INTEGER, rows TEXT);
      INSERT OR IGNORE INTO planner VALUES(1,0,'[]');
      CREATE TABLE IF NOT EXISTS schedule(id INTEGER PRIMARY KEY, morning TEXT, evening TEXT, revision INTEGER);
      INSERT OR IGNORE INTO schedule VALUES(1,'08:30','20:30',0);
      CREATE TABLE IF NOT EXISTS changes(token TEXT PRIMARY KEY, expires INTEGER, change TEXT);`);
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
  planner() {
    const { version, rows } = this.read();
    return json('{"version":' + version + ',"rows":' + rows + ',"shared":' + JSON.stringify(this.times()) + "}");
  }
  async fetch(request: Request) {
    const { pathname } = new URL(request.url);
    const allowed = pathname === "/api/tasks" ? ["GET", "PUT"] : [pathname === "/mcp" ? "POST" : "PUT"];
    if (!allowed.includes(request.method)) return status(405);
    if (request.method === "GET") return this.planner();
    const max = pathname === "/api/tasks" ? limit + 100 : pathname === "/mcp" ? 65_536 : 512;
    if (Number(request.headers.get("Content-Length")) > max) return status(413);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > max) return status(413);
    const body = new TextDecoder().decode(bytes);
    if (pathname === "/mcp") {
      const answer = await this.answer(body);
      return answer ? json(JSON.stringify(answer)) : status(202);
    }
    try {
      if (pathname === "/api/schedule") {
        const { morning, evening, revision } = checkedTimes(JSON.parse(body));
        const saved = this.sql.exec("UPDATE schedule SET morning=?,evening=?,revision=revision+1 WHERE id=1 AND revision=? RETURNING revision",
          morning, evening, revision).toArray();
        return saved.length ? json(JSON.stringify(this.times())) : status(409);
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
