import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, period } from "../src/daily.ts";
const row = { id:"x", revision:1, title:"Draft", plannedAt:"2027-01-01T10:00:00.000Z",
  dueAt:"2027-01-02T10:00:00.000Z", done:false, event:false, nextStep:null, moves:0 };
const base = {id:"x", expectedRevision:1};
test("check-in windows follow Tallinn winter and summer time",()=>{
  assert.equal(period("2027-01-01T06:29:00Z"),null);
  assert.equal(period("2027-01-01T06:30:00Z"),"2027-01-01 Morning");
  assert.equal(period("2027-07-01T17:30:00Z"),"2027-07-01 Evening");
  assert.equal(period("2027-07-01T21:00:00Z"),null);
});
test("progress stays open and moving preserves deadlines and events",()=>{
  const fixed = {...row,id:"fixed",event:true};
  const rows = answer([row,fixed],{...base,kind:"progress",nextStep:"Finish"});
  assert.equal(rows[0].done,false);
  const next = answer(rows,{...base,expectedRevision:2,kind:"reschedule",plannedAt:"2027-01-01T11:00:00Z"});
  assert.equal(next[0].moves,1);
  assert.equal(next[0].dueAt,row.dueAt);
  assert.equal(next[1],fixed);
  assert.equal(next[0].nextStep,"Finish");
});
test("reject events, ambiguous changes and repeated replies",()=>{
  const done = {...base,kind:"complete"} as const;
  assert.throws(()=>answer([{...row,event:true}],done));
  assert.throws(()=>answer([row],{...done,...{nextStep:"Keep open"}}));
  assert.throws(()=>answer(answer([row],done),done));
});
