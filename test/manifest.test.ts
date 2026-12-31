import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

test("the install manifest references real icons", async () => {
  const root = resolve(import.meta.dirname, "..");
  const manifest = JSON.parse(await readFile(resolve(root, "public/manifest.webmanifest"), "utf8")) as {
    icons?: { src?: string; sizes?: string; type?: string }[];
  };
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    assert.match(icon.src ?? "", /^\/[\w.-]+\.png$/);
    assert.equal(icon.type, "image/png");
    assert.ok(icon.sizes);
    assert.equal(icon.purpose, "any maskable");
    const file = await readFile(resolve(root, "public", icon.src!.slice(1)));
    assert.ok(file.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")), icon.src);
    assert.equal(file.readUInt32BE(16), Number(icon.sizes!.split("x")[0]), icon.src);
    assert.equal(file.readUInt32BE(20), Number(icon.sizes!.split("x")[1]), icon.src);
  }
});
