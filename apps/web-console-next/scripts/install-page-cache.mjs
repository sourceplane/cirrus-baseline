#!/usr/bin/env node
// Puts the page cache in front of OpenNext's worker, after every build.
// `.open-next/worker.js` stays the one entry the deploy and the prebuilt
// console artifact know (component.yaml, console-artifact.mjs); OpenNext's own
// moves beside it as app-worker.js. Safe to run twice.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(app, ".open-next");
const entry = path.join(out, "worker.js");
const source = fs.readFileSync(path.join(app, "worker", "entry.mjs"), "utf8");

if (!fs.existsSync(entry)) {
  console.error("✕ install-page-cache: .open-next/worker.js is missing; run the OpenNext build first");
  process.exit(1);
}
if (fs.readFileSync(entry, "utf8") !== source) {
  fs.renameSync(entry, path.join(out, "app-worker.js"));
  fs.writeFileSync(entry, source);
}
fs.copyFileSync(path.join(app, "worker", "page-cache.mjs"), path.join(out, "page-cache.mjs"));
console.log("✓ page cache installed in front of the console Worker");
