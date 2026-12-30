// Lets a Claude or ChatGPT chat read and change tasks through a few checked tools (MCP).
// It talks to the private Daymark server, so that server itself is never shown to the chat.
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { createInterface } from "node:readline";
import { createChat, Unreachable, type Change } from "../src/chat.ts";
import { type Entry } from "../src/plan.ts";
import { checked } from "../src/sync.ts";

const server = new URL(process.env.DAYMARK_URL || "http://127.0.0.1:4188");
if (server.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(server.hostname))
  throw Error("DAYMARK_URL must use https unless it is this computer.");
const access = process.env.DAYMARK_KEY;
if (!access || !/^[a-f0-9]{64}$/.test(access)) throw Error("Set DAYMARK_KEY to your private sync key or a paired device token.");

type Planner = { version: number; rows: Entry[] };
async function request(body?: string): Promise<Planner | null> {
  const response = await fetch(new URL("/api/tasks", server), {
    method: body ? "PUT" : "GET", body, redirect: "error", signal: AbortSignal.timeout(6000),
    headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
  }).catch(() => { throw new Unreachable("Cannot reach the Daymark server."); });
  if (response.status === 409) return null; // Another device saved first.
  if (response.status === 401) throw Error("The Daymark server rejected the access key.");
  if (response.status === 413) throw Error("The planner is full. Nothing was saved.");
  if (response.status >= 500) throw new Unreachable("The Daymark server is unavailable.");
  if (!response.ok) throw Error("The Daymark server refused the request.");
  const { version, rows } = await response.json().catch(() => { throw new Unreachable("The Daymark server sent an incomplete answer."); });
  if (!Number.isSafeInteger(version)) throw Error("The Daymark server sent an invalid answer.");
  return { version, rows: checked(rows) };
}
const changes = new Map<string, Change>();
const answerText = createChat({
  async load() { return (await request())!; },
  async save(version, rows) { return !!await request(JSON.stringify({ version, rows })); },
  async recall(token) { return changes.get(token); },
  async keep(token, change) {
    for (const [id, { expires }] of changes) if (expires < Date.now()) changes.delete(id);
    if (changes.size >= 200) changes.delete(changes.keys().next().value!);
    changes.set(token, change);
  },
});

if (process.argv.includes("--http")) {
  const secret = process.env.DAYMARK_CHAT_KEY;
  if (!secret || !/^[a-f0-9]{64}$/.test(secret) || secret === access)
    throw Error("Set DAYMARK_CHAT_KEY to its own 32 random bytes in lowercase hex.");
  const expected = Buffer.from("Bearer " + secret);
  createServer(async (req, res) => {
    const end = (status: number, body?: object) => {
      res.writeHead(status, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(body ? { "Content-Type": "application/json" } : {}) });
      res.end(body && JSON.stringify(body));
    };
    try {
      if (req.url !== "/mcp") return end(404);
      const supplied = Buffer.from(req.headers.authorization || "");
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return end(401);
      if (req.method !== "POST") return end(405);
      const parts = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 65_536) return end(413);
        parts.push(chunk);
      }
      const answer = await answerText(Buffer.concat(parts).toString());
      return answer ? end(200, answer) : end(202);
    } catch { if (!res.headersSent) end(400); }
  }).listen(Number(process.env.PORT || 4189), "127.0.0.1");
} else {
  // Started by a desktop chat app. Standard output carries only protocol messages.
  createInterface({ input: process.stdin }).on("line", async line => {
    if (!line.trim()) return;
    const answer = await answerText(line);
    if (answer) process.stdout.write(JSON.stringify(answer) + "\n");
  });
}
