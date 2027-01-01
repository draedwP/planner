import type { Entry } from "./plan.ts";
import { withLock } from "./lock.ts";

export const pendingKey = "daymark.pending.1";
export type Pending = { receipt:string; digest:string; created:number };
const hex = /^[a-f0-9]{64}$/;
const day = 86400000;

export function decodePending(raw:string|null, now=Date.now()):Pending|null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value.receipt !== "string" || !hex.test(value.receipt) ||
        typeof value.digest !== "string" || !hex.test(value.digest) ||
        !Number.isSafeInteger(value.created) || value.created > now || now-value.created >= day)
      return null;
    return {receipt:value.receipt,digest:value.digest,created:value.created};
  } catch { return null; }
}

export function readPending() {
  return decodePending(localStorage.getItem(pendingKey));
}

// Bind the exact expected result without persisting the reply or task preview.
export async function resultDigest(receipt:string, slot:string, task:Entry) {
  const input = new TextEncoder().encode(JSON.stringify([receipt,slot,task]));
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256",input));
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}

export async function reserve(receipt:string, slot:string, task:Entry, check:()=>void) {
  if (typeof receipt !== "string" || !hex.test(receipt)) throw Error("Invalid confirmation receipt.");
  const digest = await resultDigest(receipt,slot,task);
  return withLock(pendingKey,()=>{
    if (readPending()) throw Error("Check your pending confirmation first.");
    check();
    const record = {receipt,digest,created:Date.now()};
    localStorage.setItem(pendingKey,JSON.stringify(record));
    return record;
  });
}

export function release(record:Pending) {
  return withLock(pendingKey,()=>{
    const current = readPending();
    if (current?.receipt === record.receipt && current.created === record.created)
      localStorage.removeItem(pendingKey);
    return readPending();
  });
}
