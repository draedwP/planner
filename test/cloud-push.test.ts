import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import worker from "../cloud/worker.ts";
import { key, planner, row } from "./cloud-planner.ts";
import { encrypt } from "../cloud/webpush.ts";

const now = Date.parse("2027-01-04T10:00:00.000Z");

function browser(name: string) {
  const own = createECDH("prime256v1"), auth = randomBytes(16);
  const point = own.generateKeys();
  return {
    subscription: { endpoint: "https://web.push.apple.com/" + name, keys: { auth: auth.toString("base64url"), p256dh: point.toString("base64url") } },
    read(body: Uint8Array) {
      const data = Buffer.from(body), salt = data.subarray(0, 16), sender = data.subarray(21, 86);
      const secret = Buffer.from(hkdfSync("sha256", own.computeSecret(sender), auth, Buffer.concat([Buffer.from("WebPush: info\0"), point, sender]), 32));
      const part = (label: string, size: number) => Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: " + label + "\0", size));
      const cipher = createDecipheriv("aes-128-gcm", part("aes128gcm", 16), part("nonce", 12));
      cipher.setAuthTag(data.subarray(-16));
      const plain = Buffer.concat([cipher.update(data.subarray(86, -16)), cipher.final()]);
      assert.equal(plain.at(-1), 2);
      return JSON.parse(plain.subarray(0, -1).toString());
    },
  };
}
function network(t: { mock: { method: Function; timers: { enable: Function } } }, status: () => number) {
  const calls: { url: string; init: { headers: Record<string, string>; body: Uint8Array } }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: never) => {
    calls.push({ url, init });
    return new Response(null, { status: status() });
  });
  return calls;
}

test("encryption matches the example in RFC 8291", async () => {
  const body = await encrypt({ endpoint: "", keys: { auth: "BTBZMqHH6r4Tts7J_aSIgg",
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4" } },
    "When I grow up, I want to be a watermelon",
    { publicKey: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8", privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" },
    Uint8Array.from(Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url")));
  assert.equal(Buffer.from(body).toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});
test("a due deadline alerts a closed device once, signed and without the title", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: now - 60_000 });
  const calls = network(t as never, () => 201), { send, tick } = planner(), phone = browser("phone");
  const dueAt = new Date(now + 60 * 60_000).toISOString(), own = new Date(now + 10 * 60_000).toISOString();
  assert.equal((await send("/api/push", "PUT", phone.subscription)).status, 409);
  const { publicKey } = await (await send("/api/push")).json() as { publicKey: string };
  assert.equal((await (await send("/api/push")).json() as { publicKey: string }).publicKey, publicKey);
  assert.equal((await send("/api/push", "PUT", phone.subscription)).status, 204);
  assert.equal((await send("/api/tasks", "PUT", { version: 0, rows: [row("a", { dueAt }), row("own", { dueAt: own, remindBefore: [10] }), row("done", { dueAt, done: true })] })).status, 200);
  await tick();
  assert.equal(calls.length, 0);
  t.mock.timers.setTime(now);
  await tick();
  await tick();
  assert.equal(calls.length, 2); // The usual hour before, and that task's own 10 minutes.
  for (const { url, init } of calls) {
    assert.equal(url, phone.subscription.endpoint);
    assert.deepEqual(Object.keys(phone.read(init.body)), ["tag"]);
    assert.ok(Number(init.headers.TTL) > 0 && Number(init.headers.TTL) <= 300);
    const [, jwt, sent] = /^vapid t=(.+), k=(.+)$/.exec(init.headers.Authorization)!;
    const [head, claims, signature] = jwt.split("."), point = Buffer.from(sent, "base64url");
    assert.equal(sent, publicKey);
    const { aud, sub, exp } = JSON.parse(Buffer.from(claims, "base64url").toString());
    assert.deepEqual([aud, sub, exp], ["https://web.push.apple.com", "https://daymark.example.test", now / 1000 + 12 * 3600]);
    assert.ok(verify("sha256", Buffer.from(head + "." + claims), { dsaEncoding: "ieee-p1363", key: createPublicKey({ format: "jwk",
      key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } }) }, Buffer.from(signature, "base64url")));
  }
});
test("the scheduled Cloudflare alert route runs without a paired-device table", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: now - 60_000 });
  const calls = network(t as never, () => 201), { send, object } = planner(), phone = browser("scheduled");
  await send("/api/push");
  await send("/api/push", "PUT", phone.subscription);
  await send("/api/tasks", "PUT", { version: 0, rows: [row("scheduled", { dueAt: new Date(now + 60 * 60_000).toISOString() })] });
  const env = { DAYMARK_KEY: key, PLANNER: { idFromName: () => ({}), get: () => ({ fetch: (request: Request) => object.fetch(request) }) } } as never;
  t.mock.timers.setTime(now);
  await worker.scheduled({}, env);
  assert.equal(calls.length, 1);
});
test("a failed alert is retried, and a device that is gone is forgotten", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: now - 60_000 });
  let status = 500;
  const calls = network(t as never, () => status), { send, tick } = planner();
  await send("/api/push");
  await send("/api/push", "PUT", browser("phone").subscription);
  await send("/api/tasks", "PUT", { version: 0, rows: [row("a", { dueAt: new Date(now + 60 * 60_000).toISOString() })] });
  t.mock.timers.setTime(now);
  await tick();
  t.mock.timers.setTime(now + 60_000);
  status = 410;
  await tick();
  await tick();
  assert.equal(calls.length, 2);
});
test("check-in alerts are opt-in and follow a changed time", async t => {
  const start = Date.parse("2027-01-04T05:00:00.000Z"); // 07:00 in Tallinn.
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const calls = network(t as never, () => 201), { send, tick } = planner(), on = browser("on");
  await send("/api/push");
  await send("/api/push", "PUT", { ...on.subscription, checkIns: true });
  await send("/api/push", "PUT", browser("off").subscription);
  await send("/api/tasks", "PUT", { version: 0, rows: [row("a", { plannedAt: new Date(now).toISOString() })] });
  assert.equal((await send("/api/schedule", "PUT", { morning: "07:30", evening: "20:30", revision: 0 })).status, 200);
  t.mock.timers.setTime(start + 30 * 60_000);
  await tick();
  assert.deepEqual(calls.map(c => c.url), [on.subscription.endpoint]);
  assert.equal((await send("/api/push", "DELETE", on.subscription)).status, 204);
});
test("revoking one device stops only its alerts", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: now - 60_000 });
  const calls = network(t as never, () => 201), { send, tick } = planner();
  const pair = async () => {
    const { code } = await (await send("/api/device/invite", "POST", {})).json() as { code: string };
    return await (await send("/api/device/pair", "POST", { code })).json() as { token: string; id: string };
  };
  const [lost, kept] = [await pair(), await pair()], names = ["lost", "kept", "owner"].map(browser);
  await send("/api/push");
  for (const [i, token] of [lost.token, kept.token, key].entries())
    assert.equal((await send("/api/push", "PUT", names[i].subscription, token)).status, 204);
  await send("/api/tasks", "PUT", { version: 0, rows: [row("a", { dueAt: new Date(now + 60 * 60_000).toISOString() })] });
  assert.equal((await send("/api/device/revoke", "POST", { id: lost.id })).status, 204);
  assert.equal((await send("/api/push", "PUT", names[0].subscription, lost.token)).status, 401);
  t.mock.timers.setTime(now);
  await tick();
  assert.deepEqual(calls.map(c => c.url).sort(), [names[1], names[2]].map(b => b.subscription.endpoint).sort());
});
test("a device revoked while uploading cannot save the request body", async () => {
  const { send, object } = planner();
  const invite = await (await send("/api/device/invite", "POST", {})).json() as { code: string };
  const paired = await (await send("/api/device/pair", "POST", { code: invite.code })).json() as { token: string; id: string };
  let pulled = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (pulled) return;
      pulled = true;
      assert.equal((await send("/api/device/revoke", "POST", { id: paired.id })).status, 204);
      controller.enqueue(new TextEncoder().encode(JSON.stringify({ version: 0, rows: [row("late")] })));
      controller.close();
    },
  });
  const request = new Request("https://daymark.example.test/api/tasks", {
    method: "PUT", body, duplex: "half", headers: {
      Authorization: "Bearer " + paired.token, "Content-Type": "application/json",
    },
  } as RequestInit);
  assert.equal((await object.fetch(request)).status, 401);
  assert.deepEqual((await (await send("/api/tasks")).json() as { rows: unknown[] }).rows, []);
});
test("a paired device cannot switch off or take over another device's alerts", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: now - 60_000 });
  const calls = network(t as never, () => 201), { send, tick } = planner();
  const pair = async () => {
    const { code } = await (await send("/api/device/invite", "POST", {})).json() as { code: string };
    return (await (await send("/api/device/pair", "POST", { code })).json() as { token: string }).token;
  };
  const [first, second] = [await pair(), await pair()], phone = browser("phone").subscription;
  const guess = { endpoint: phone.endpoint, keys: browser("x").subscription.keys };
  await send("/api/push");
  assert.equal((await send("/api/push", "PUT", phone, first)).status, 204);
  for (const body of [{ endpoint: phone.endpoint }, guess])
    assert.equal((await send("/api/push", "DELETE", body, second)).status, 403);
  for (const endpoint of [phone.endpoint, phone.endpoint.replace("web.push", "WEB.PUSH")])
    assert.equal((await send("/api/push", "PUT", { ...guess, endpoint }, second)).status, 403);
  await send("/api/tasks", "PUT", { version: 0, rows: [row("a", { dueAt: new Date(now + 60 * 60_000).toISOString() })] });
  t.mock.timers.setTime(now);
  await tick();
  assert.equal(calls.length, 1);
  // The same browser, paired again, proves itself with the subscription's own keys.
  assert.equal((await send("/api/push", "PUT", phone, second)).status, 204);
  assert.equal((await send("/api/push", "DELETE", { endpoint: phone.endpoint }, first)).status, 403);
  assert.equal((await send("/api/push", "DELETE", { endpoint: phone.endpoint }, second)).status, 204);
  assert.equal((await send("/api/push", "PUT", phone, first)).status, 204);
  assert.equal((await send("/api/push", "DELETE", { endpoint: phone.endpoint })).status, 204); // The owner key always may.
});
test("bad subscriptions and the internal schedule address are refused", async () => {
  const { send } = planner(), { subscription } = browser("x");
  await send("/api/push");
  for (const endpoint of ["http://web.push.apple.com/x", "https://example.test/x", "https://web.push.apple.com.example.test/x", "nope"])
    assert.equal((await send("/api/push", "PUT", { ...subscription, endpoint })).status, 400);
  const env = { DAYMARK_KEY: key, PLANNER: { idFromName: () => { throw Error("Reached the planner"); } } } as never;
  assert.equal((await worker.fetch(new Request("https://daymark.example.test/alerts", { headers: { Authorization: "Bearer " + key } }), env)).status, 404);
  assert.equal((await worker.fetch(new Request("https://daymark.example.test/api/push"), env)).status, 401);
});
