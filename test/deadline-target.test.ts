import test from "node:test";
import assert from "node:assert/strict";
import { deadlineTarget } from "../src/reminders/target.ts";
import { defaults, reminders } from "../src/reminders/schedule.ts";

const item = {id:"series:2",done:false,event:false,revision:1,moves:0,title:"Example",
  dueAt:"2027-01-03T10:00:00Z",plannedAt:null,nextStep:null};
const earlier = {...item,id:"series:1",dueAt:"2027-01-02T10:00:00Z"};
test("deadline and overdue tags including snoozes pick one recurring occurrence",()=>{
  for (const alarm of reminders([item],defaults,[])) {
    assert.equal(deadlineTarget([earlier,item],alarm.key),item);
    assert.equal(deadlineTarget([earlier,item],alarm.key+"#2"),item);
  }
});
test("stale, invalid, completed, ambiguous and event targets never select a task",()=>{
  const tag = reminders([item],defaults,[])[0].key;
  for (const rows of [[earlier],[item,item],[{...item,event:true}],[{...item,done:true}],
    [{...item,dueAt:earlier.dueAt}]]) assert.equal(deadlineTarget(rows,tag),undefined);
  for (const bad of ["",tag+"#oops",tag.replace("deadline","planned"),"null"])
    assert.equal(deadlineTarget([item],bad),undefined);
});
