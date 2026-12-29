import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePending, resultDigest } from "../src/pending.ts";

const record = {receipt:"a".repeat(64),digest:"b".repeat(64),created:1000};
test("pending confirmation expires after a day and rejects malformed records",()=>{
  const raw = JSON.stringify(record);
  assert.deepEqual(decodePending(raw,1000),record);
  assert.equal(decodePending(raw,999),null);
  assert.equal(decodePending(raw,86401000),null);
  for (const value of ["{","null",JSON.stringify({...record,receipt:"bad"}),JSON.stringify({...record,digest:[]})])
    assert.equal(decodePending(value,1000),null);
});
test("confirmation matches only the exact reply result, slot and receipt",async()=>{
  const task = {id:"test",title:"Example",revision:2,done:false,nextStep:"Read",moves:0,
    plannedAt:null,dueAt:null,event:false};
  const digest = await resultDigest(record.receipt,"Morning",task);
  assert.equal(digest,await resultDigest(record.receipt,"Morning",{...task}));
  assert.notEqual(digest,await resultDigest(record.receipt,"Evening",task));
  assert.notEqual(digest,await resultDigest(record.digest,"Morning",task));
  assert.notEqual(digest,await resultDigest(record.receipt,"Morning",{...task,done:true}));
});
