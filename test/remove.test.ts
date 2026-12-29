import { test } from "node:test";
import assert from "node:assert/strict";
import { remove, restore, save, seriesFrom, todayPlan, type Entry } from "../src/plan.ts";
import { answer } from "../src/daily.ts";
import { coach } from "../src/coach/coach.ts";
import { deadlineTarget } from "../src/reminders/target.ts";
import { defaults, reminders } from "../src/reminders/schedule.ts";
import { repeat } from "../src/repeat.ts";
import { checked, reconcile, rejoin } from "../src/sync.ts";

const now = Date.parse("2027-01-04T08:00:00.000Z");
const task: Entry = { id:"a", title:"Private title", nextStep:"Private step", revision:1,
  plannedAt:"2027-01-04T09:00:00.000Z", dueAt:"2027-01-04T15:00:00.000Z", done:false, moves:0,
  event:false, area:"Home", estimateMinutes:20 };
const meeting: Entry = { id:"m", title:"Meeting", nextStep:null, revision:2,
  plannedAt:"2027-01-04T10:00:00.000Z", dueAt:null, done:false, moves:0, event:true };

test("a deleted item keeps no content and leaves every view, reminder and check-in",()=>{
  const rows = remove([task,meeting],[task,meeting]);
  assert.doesNotMatch(JSON.stringify(rows),/Private|Home|Meeting/);
  assert.deepEqual(rows.map(r=>[r.id,r.revision,r.event,r.done,r.deleted]),[["a",2,false,true,true],["m",3,true,true,true]]);
  checked(JSON.parse(JSON.stringify(rows)));
  assert.equal(coach(rows,now).main,null);
  assert.deepEqual(todayPlan(rows,"2027-01-04",now),{deadline:undefined,overdue:[],picks:[]});
  assert.deepEqual(reminders(rows,defaults,[]),[]);
  assert.equal(deadlineTarget(rows,JSON.stringify(["deadline","a",task.dueAt,60])),undefined);
  assert.throws(()=>answer(rows,{id:"a",expectedRevision:2,kind:"progress",nextStep:"x"}));
  assert.throws(()=>save(rows,task));
});
test("undo restores the exact content once and never overwrites a later change",()=>{
  const removed = remove([task,meeting],[task]);
  const rows = restore(removed,[task]);
  assert.deepEqual(rows,[{...task,revision:3},meeting]);
  assert.throws(()=>restore(rows,[task]));
  assert.throws(()=>restore([],[task]));
});
test("deleting is refused when any item changed since it was shown",()=>{
  const newer = {...task,revision:2,title:"Edited elsewhere"};
  assert.throws(()=>remove([newer,meeting],[task,meeting]));
  assert.throws(()=>remove([meeting],[task]));
  const gone = remove([task],[task]);
  assert.throws(()=>remove(gone,gone));
});
test("a series deletion keeps earlier and completed occurrences",()=>{
  let rows = repeat([meeting],{...task,revision:0},1,12);
  rows = rows.map(r=>r.id==="a:4" ? {...r,revision:2,done:true} : r);
  const later = seriesFrom(rows,rows.find(r=>r.id==="a:2")!);
  assert.deepEqual(later.map(r=>r.id),["a:2","a:3","a:5","a:6","a:7","a:8","a:9","a:10","a:11"]);
  const left = remove(rows,later).filter(r=>!r.deleted).map(r=>r.id);
  assert.deepEqual(left,["m","a","a:1","a:4"]);
  assert.deepEqual(seriesFrom(rows,meeting),[meeting]);
});
test("a deletion syncs, but an edit made elsewhere survives it",()=>{
  const [gone] = remove([task],[task]);
  const edited = {...task,revision:2,title:"Edited"};
  assert.deepEqual(reconcile([task],[gone],[task]),[gone]);
  assert.deepEqual(reconcile([task],[task],[gone]),[gone]);
  // Deleted here and edited there. The edit stays and no empty copy appears.
  assert.deepEqual(reconcile([task],[gone],[edited]),[edited]);
  assert.deepEqual(rejoin([task],[gone],[edited]),[edited]);
  // Edited here and deleted there. The edit returns as a copy.
  const rows = reconcile([task],[edited],[gone]);
  assert.deepEqual(rows[0],gone);
  assert.equal(rows[1].title,"Conflict · Edited");
});
test("sync rejects a malformed deletion",()=>{
  const [gone] = remove([task],[task]);
  for (const bad of [{...gone,deleted:false},{...gone,done:false},{...gone,title:"Kept"},{...gone,dueAt:task.dueAt}])
    assert.throws(()=>checked([bad]));
});
