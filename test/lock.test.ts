import assert from "node:assert/strict";
import { test } from "node:test";
import { withLock } from "../src/lock.ts";

test("lock fallback serializes work when Web Locks is unavailable", async () => {
  const original = globalThis.navigator;
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  try {
    const order: string[] = [];
    let release!: () => void;
    const first = withLock("synthetic", async () => {
      order.push("first");
      await new Promise<void>(resolve => { release = resolve; });
      order.push("first-done");
      return 1;
    });
    const second = withLock("synthetic", async () => {
      order.push("second");
      return 2;
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(order, ["first"]);
    release();
    assert.equal(await first, 1);
    assert.equal(await second, 2);
    assert.deepEqual(order, ["first", "first-done", "second"]);
  } finally {
    Object.defineProperty(globalThis, "navigator", { value: original, configurable: true });
  }
});

test("lock fallback releases after a failed callback", async () => {
  const original = globalThis.navigator;
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  try {
    await assert.rejects(() => withLock("synthetic-failure", () => { throw Error("synthetic"); }), /synthetic/);
    assert.equal(await withLock("synthetic-failure", () => "recovered"), "recovered");
  } finally {
    Object.defineProperty(globalThis, "navigator", { value: original, configurable: true });
  }
});
