import test from "node:test";
import assert from "node:assert/strict";
import { handoffToken, question, proposal } from "../src/handoff.ts";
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

test("reopen the same device question without saving a transcript or task text",()=>{
  let raw:string|null=null;
  const store=()=>({getItem:()=>raw,setItem:(_:string,value:string)=>{raw=value;}});
  const slot = "2027-01-02 Morning";
  const token = handoffToken(slot,task,store);
  assert.equal(handoffToken(slot,task,store),token);
  assert.ok(!String(raw).includes(task.title));
  for (const [period,row] of [[slot,{...task,revision:6}],[slot,{...task,id:"other"}],
    ["2027-01-02 Evening",task]] as const) {
    const fresh = handoffToken(period,row,store);
    assert.notEqual(fresh,token);
    assert.throws(()=>proposal(token+" DONE",fresh,row));
  }
});

test("corrupt or unavailable storage cannot inject text into the prompt",()=>{
  const slot = "2027-01-02 Morning";
  const target = JSON.stringify([slot,task.id,task.revision]);
  const store = ()=>({getItem:()=>JSON.stringify({target,token:"bad\nvalue"}),setItem:()=>{}});
  for (const storage of [store,()=>{throw Error("blocked");}]) {
    const token = handoffToken(slot,task,storage);
    assert.match(token,/^[a-f0-9-]{36}$/);
    assert.equal(proposal(token+" DONE",token,task).kind,"complete");
  }
});
