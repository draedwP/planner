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
