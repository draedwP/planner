import test from "node:test";
import assert from "node:assert/strict";
import { schedule, currentQuestion } from "../scripts/question.ts";
import { answer } from "../src/daily.ts";

const task = {id:"private:2", title:"Sensitive title", nextStep:"Sensitive step", revision:3,
  plannedAt:"2027-01-02T07:00:00.000Z",dueAt:"2027-01-02T18:00:00.000Z",moves:0,done:false,event:false};
const card = (rows = [task], time = "07:00") =>
  currentQuestion(rows,new Date("2027-01-02T"+time+":00Z"),"fixture",schedule("09:00","21:00"));
test("questions respect the Tallinn schedule and skip days without eligible tasks",()=>{
  assert.equal(card([task],"06:59"),null);
  assert.equal(card([{...task,event:true}]),null);
  assert.equal(card([{...task,done:true}]),null);
  assert.equal(card([{...task,dueAt:null,plannedAt:"2027-01-03T08:00:00.000Z"}]),null);
  assert.match(card()!.prompt,/Morning/);
  assert.match(card([task],"19:00")!.prompt,/Evening/);
  assert.throws(()=>schedule("09:00","08:00"));
  assert.throws(()=>schedule("24:00"));
});
test("prompt is opaque and preview rejects changed targets, stale revisions and replay after save",()=>{
  const {prompt} = card()!;
  for (const field of [task.id,task.title,task.nextStep,task.dueAt]) assert.ok(!prompt.includes(field));
  const reply = prompt.match(/[a-f0-9]{32}/)![0]+" NEXT Edit";
  const change = card()!.preview(reply);
  assert.equal(change.id,task.id);
  assert.equal(task.revision,3);
  const next = answer([task],change);
  assert.equal(next[0].done,false);
  assert.equal(next[0].nextStep,"Edit");
  assert.equal(next[0].dueAt,task.dueAt);
  for (const other of [card(next),card([{...task,id:"private:3"}]),card([task],"19:00")])
    assert.throws(()=>other!.preview(reply));
});
test("an owner preview receipt expires when the slot, task or revision changes",()=>{
  const change = {id:task.id,expectedRevision:3,kind:"complete"};
  const receipt = card()!.receipt(change);
  assert.equal(card()!.receipt(change),receipt);
  for (const other of [card([{...task,revision:4}]),card([{...task,id:"other"}]),card([task],"19:00")])
    assert.notEqual(other!.receipt(change),receipt);
});
test("server question follows Today's approaching deadline over an earlier work block",()=>{
  const planned = {...task,dueAt:null};
  const urgent = {...task,id:"urgent",plannedAt:null};
  const cardNow = currentQuestion([planned,urgent],new Date("2027-01-02T07:00:00Z"),"fixture",schedule())!;
  assert.equal(cardNow.preview(cardNow.prompt.match(/[a-f0-9]{32} DONE/)![0]).id,"urgent");
});
