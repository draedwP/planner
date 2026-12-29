import { test } from "node:test";
import assert from "node:assert/strict";
import { backupRows, decodeBackup, encodeBackup, mergeBackup, readable } from "../src/backup.ts";
import { remove, type Entry } from "../src/plan.ts";

const saved = "2027-01-04T08:00:00.000Z";
const row = (id: string, changes = {}): Entry => ({ id, title:"Practice Ä 🎯", nextStep:null, revision:2,
  plannedAt:null, dueAt:"2027-01-04T15:00:00.000Z", done:false, moves:1, event:false, ...changes });

test("a backup returns every field unchanged",()=>{
  const rows = [row("a",{area:"Home",estimateMinutes:20}),row("a:1"),...remove([row("z")],[row("z")])];
  const back = decodeBackup(encodeBackup(rows,saved));
  assert.deepEqual(back,{savedAt:saved,rows});
  assert.deepEqual(mergeBackup([],back.rows),{rows:rows.slice(0,2),added:2,kept:0});
});
test("task-only backups leave manual events out unless explicitly included",()=>{
  const task = row("task");
  const event = { ...row("event"), event:true, plannedAt:"2027-01-12T10:00:00.000Z" };
  assert.deepEqual(backupRows([task,event]).map(item=>item.id),["task"]);
  assert.deepEqual(backupRows([task,event],true).map(item=>item.id),["task","event"]);
});
test("restoring twice adds nothing and current work always wins",()=>{
  const current = [row("a",{revision:3,done:true}),...remove([row("b")],[row("b")]),row("c")];
  const backup = [row("a"),row("b"),row("c"),row("d")];
  const once = mergeBackup(current,backup);
  assert.deepEqual(once.rows,[...current,row("d")]);
  assert.deepEqual([once.added,once.kept],[1,2]);
  assert.deepEqual(mergeBackup(once.rows,backup).rows,once.rows);
  assert.equal(mergeBackup(once.rows,backup).added,0);
});
test("foreign, truncated, newer and invalid files are rejected whole",()=>{
  const text = encodeBackup([row("a")],saved);
  const value = JSON.parse(text);
  for (const bad of ["",text.slice(0,-9),"[]","null",JSON.stringify({rows:[row("a")]}),
    JSON.stringify({...value,version:2}),JSON.stringify({...value,savedAt:"soon"}),
    JSON.stringify({...value,rows:[row("a"),row("a")]}),
    JSON.stringify({...value,rows:[row("a"),{...row("b"),revision:0}]}),
    JSON.stringify({...value,rows:[row("a",{dueAt:"tomorrow"})]})]) assert.throws(()=>decodeBackup(bad),Error,bad);
  assert.throws(()=>decodeBackup(" ".repeat(10_000_001)),/under 10 MB/);
});
test("the start check accepts every planner the app writes and flags damage",()=>{
  assert.equal(readable(JSON.stringify({rows:[row("a")],timer:null})).rows.length,1);
  for (const bad of ["{","null","[]","{}",'{"rows":{}}','{"rows":[null]}','{"rows":[{"id":1,"title":"x"}]}'])
    assert.throws(()=>readable(bad));
});
