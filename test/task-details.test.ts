import { test } from "node:test";
import assert from "node:assert/strict";
import { save, taskDetails } from "../src/plan.ts";
import { repeat } from "../src/repeat.ts";
import { checked } from "../src/sync.ts";
import { answer } from "../src/daily.ts";

const first = {id:"sample",title:"Draft",done:false,event:false,revision:0,moves:0,
  nextStep:null,dueAt:"2027-01-12T10:00:00.000Z",plannedAt:"2027-01-12T09:00:00.000Z"};

test("legacy tasks still work and optional details can be cleared",()=>{
  const [old] = checked(save([], first));
  assert.equal(taskDetails(old),"");
  const [updated] = save([old],{...old,area:"Study",estimateMinutes:15});
  assert.equal(taskDetails(updated),"Study · 15 min");
  const cleared = save([updated],{...updated,area:undefined,estimateMinutes:undefined});
  assert.equal(taskDetails(checked(JSON.parse(JSON.stringify(cleared)))[0]),"");
});

test("series details are independent and survive progress and rescheduling",()=>{
  const rows = repeat([],{...first,area:"Study",estimateMinutes:30},1,2);
  const edited = save(rows,{...rows[1],area:"Work",estimateMinutes:10});
  const partial = answer(edited,{id:"sample:1",expectedRevision:2,kind:"progress",nextStep:"Edit"});
  const moved = answer(partial,{id:"sample:1",expectedRevision:3,kind:"reschedule",
    plannedAt:"2027-01-13T09:30:00.000Z"});
  assert.deepEqual(checked(moved).map(taskDetails),["Study · 30 min","Work · 10 min"]);
  assert.equal(moved[1].done,false);
  assert.equal(moved[1].dueAt,rows[1].dueAt);
  assert.throws(()=>save(moved,edited[1]));
});

test("invalid metadata fails on save and sync",()=>{
  for (const fields of [{area:" "},{area:"x".repeat(61)},{area:"a\nb"},{area:"Study",event:true},
    {estimateMinutes:0},{estimateMinutes:-1},{estimateMinutes:0.5},{estimateMinutes:Infinity}]) {
    assert.throws(()=>save([],{...first,...fields}));
    assert.throws(()=>checked([{...first,...fields,revision:1}]));
  }
  assert.throws(()=>checked([{...first,revision:1,estimateMinutes:"5"}]));
});
