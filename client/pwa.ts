import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

/** Hash of client/public: models and pictures keep their names, so their URLs carry this instead. */
export function publicHash(dir: string): string {
  const h = createHash("sha1");
  for (const f of walk(dir).sort()) h.update(path.relative(dir, f)).update(readFileSync(f));
  return h.digest("hex").slice(0, 8);
}

/** Writes dist/sw.js with the list of files to keep on the device. */
export function serviceWorker(root: string, build: string, version: string): Plugin {
  return {
    name: "racer-sw",
    apply: "build",
    closeBundle() {
      const dist = path.join(root, "dist");
      const files = walk(dist)
        .map((f) => "/" + path.relative(dist, f).split(path.sep).join("/"))
        .filter((f) => /^\/(assets|models|maps)\//.test(f) && !/\.woff$|worldPreview|tuner/.test(f))
        .map((f) => (f.startsWith("/assets/") ? f : `${f}?v=${version}`))
        .sort();
      const src = readFileSync(path.join(root, "sw.js"), "utf8");
      writeFileSync(path.join(dist, "sw.js"), src.replace("__BUILD__", build).replace("__FILES__", JSON.stringify(files)));
    },
  };
}
