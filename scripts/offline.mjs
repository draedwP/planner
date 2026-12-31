import { Resvg } from "@resvg/resvg-js";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const svg = readFileSync("dist/mark.svg");
const files = ["index.html", "manifest.webmanifest", "mark.svg"];
for (const size of [180, 192, 512]) {
  const name = "icon-" + size + ".png";
  const icon = new Resvg(svg, { fitTo: { mode: "width", value: size } });
  writeFileSync("dist/" + name, icon.render().asPng());
  files.push(name);
}
// Keep every install icon in the offline shell. This prevents a future manifest
// change from producing an installable app whose icon disappears offline.
const manifest = JSON.parse(readFileSync("dist/manifest.webmanifest", "utf8"));
for (const source of manifest.icons?.map(icon => icon.src) ?? []) {
  if (typeof source !== "string" || !source.startsWith("/") || source.includes(".."))
    throw Error("Invalid manifest icon path");
  const file = source.slice(1);
  if (!file || !readdirSync("dist", { withFileTypes: true }).some(entry => entry.isFile() && entry.name === file))
    throw Error("Manifest icon is missing from the production build: " + source);
  if (!files.includes(file)) files.push(file);
}
for (const name of readdirSync("dist/assets").sort()) {
  if (/^index-[\w-]+\.(js|css)$/.test(name)) files.push("assets/" + name);
}
const worker = readFileSync("scripts/worker.js", "utf8");
const hash = createHash("sha256").update(worker);
for (const path of files) hash.update(path).update(readFileSync("dist/" + path));
const version = hash.digest("hex").slice(0, 20);
const digests = Object.fromEntries(files.map(file => [
  "/" + file, createHash("sha256").update(readFileSync("dist/" + file)).digest("hex"),
]));
writeFileSync("dist/sw.js", [
  "const digests = " + JSON.stringify(digests) + ";",
  "const version = " + JSON.stringify(version) + ";",
  "const paths = " + JSON.stringify(files.map(file => "/" + file)) + ";",
  worker,
].join("\n"));
