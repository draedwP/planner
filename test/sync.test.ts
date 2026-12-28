import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcile } from "../src/sync.ts";

const t = { id:"x", revision:1, title:"Practice", plannedAt:null, dueAt:null,
  done:false, event:false, nextStep:null, moves:0 };
const done = {...t, revision:2, done:true};
const edited = {...t, revision:2, nextStep:"Review"};

test("pull remote completion and push independent offline edits",()=>{
  assert.deepEqual(reconcile([t],[t],[done]),[done]);
  assert.deepEqual(reconcile([t],[edited],[t]),[edited]);
  assert.deepEqual(reconcile([t],[done],[done]),[done]);
});
test("simultaneous edits preserve both versions",()=>{
  const rows = reconcile([t],[edited],[done]);
  assert.deepEqual(rows[0], done);
  assert.notEqual(rows[1].id,t.id);
  assert.equal(rows[1].nextStep,"Review");
  assert.equal(rows[1].done,false);
});
test("reject ambiguous IDs and missing history",()=>{
  assert.throws(()=>reconcile([], [t,t], []));
  assert.throws(()=>reconcile([t],[edited],[]));
  assert.throws(()=>reconcile([],[],[{...t,id:"import:1"}]));
});
