import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { extname } from "node:path";
import { checked } from "../src/sync.ts";

const key = process.env.DAYMARK_KEY;
if (!key || !/^[a-f0-9]{64}$/.test(key)) throw Error("Set DAYMARK_KEY to 32 random bytes in lowercase hex.");
process.umask(0o077);
const db = new DatabaseSync(process.env.DAYMARK_DB || "daymark.sqlite");
db.exec("CREATE TABLE IF NOT EXISTS planner (id INTEGER PRIMARY KEY, version INTEGER, rows TEXT); INSERT OR IGNORE INTO planner VALUES(1,0,'[]')");
const read = db.prepare("SELECT version, rows FROM planner WHERE id=1");
const write = db.prepare("UPDATE planner SET version=version+1,rows=? WHERE id=1 AND version=? RETURNING version,rows");
const files = new Set(readdirSync("dist", {recursive:true, encoding:"utf8"}));
const types = {".html":"text/html", ".js":"text/javascript", ".css":"text/css",
  ".svg":"image/svg+xml", ".png":"image/png", ".webmanifest":"application/manifest+json"};
const expected = Buffer.from("Bearer " + key);
createServer(async (req,res) => {
  const fail = (status:number) => { res.writeHead(status); res.end(); };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  try {
    if (req.url !== "/api/tasks") {
      const file = req.url === "/" ? "index.html" : req.url!.slice(1);
      const type = types[extname(file) as keyof typeof types];
      if (!files.has(file) || !type || req.method !== "GET") return fail(404);
      res.setHeader("Content-Type",type);
      res.end(readFileSync("dist/" + file));
      return;
    }
    const token = Buffer.from(req.headers.authorization || "");
    if (token.length !== expected.length || !timingSafeEqual(token, expected)) return fail(401);
    let result;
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
    res.end(JSON.stringify({version:result.version,rows:JSON.parse(String(result.rows))}));
  } catch { fail(400); }
}).listen(Number(process.env.PORT || 4188),"127.0.0.1");
