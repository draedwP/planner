import test from "node:test";
import assert from "node:assert/strict";
import { question, proposal } from "../src/handoff.ts";
const task = { id:"private-id", title:"Private draft", revision:5, done:false,
  dueAt:null, plannedAt:null, nextStep:null };
test("the prompt contains no task fields and the reply binds to the displayed revision",()=>{
  const text = question("2027-01-02 Morning","sample");
  assert.ok(!text.includes(task.id) && !text.includes(task.title));
  assert.deepEqual(proposal("sample NEXT Proofread","sample",task),
    {kind:"progress",nextStep:"Proofread",id:task.id,expectedRevision:5});
  assert.equal(proposal("sample DONE","sample",task).kind,"complete");
});
test("reject unrelated replies, mixed actions, placeholders and clock gaps",()=>{
  for (const text of ["other DONE","sample DONE\nsample NEXT Edit","sample NEXT <remaining step>",
    "sample MOVE 2027-03-28 03:30","sample DONE maybe","sample NEXT "])
    assert.throws(()=>proposal(text,"sample",task));
  assert.deepEqual(proposal("sample MOVE 2027-01-01 10:00","sample",task),
    {kind:"reschedule",plannedAt:"2027-01-01T08:00:00.000Z",id:task.id,expectedRevision:5});
});
