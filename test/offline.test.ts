import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyOffline } from "../src/offline.ts";

test("offline verification can use an active worker before the page is controlled", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const messages: unknown[] = [];
  const active = { postMessage(message: unknown, ports: MessagePort[]) {
    messages.push(message);
    setTimeout(() => ports[0].postMessage(true), 0);
  }};
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { serviceWorker: { controller: null, ready: Promise.resolve({active}) } },
  });
  try {
    assert.equal(await verifyOffline(true), true);
    assert.deepEqual(messages, [{type: "daymark-offline", repair: true}]);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as {navigator?: unknown}).navigator;
  }
});

test("offline verification explains browsers without service workers", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  try {
    await assert.rejects(verifyOffline(false), /Offline access is not supported in this browser/);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as {navigator?: unknown}).navigator;
  }
});

test("offline verification has the same fallback without navigator", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    delete (globalThis as {navigator?: unknown}).navigator;
    await assert.rejects(verifyOffline(false), /Offline access is not supported in this browser/);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
  }
});
