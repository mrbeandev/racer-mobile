import { defineConfig } from "vite";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { publicHash, serviceWorker } from "./pwa.js";

function appVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.resolve(__dirname, "../package.json"), "utf8")) as { version?: string };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function gitCommit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: path.resolve(__dirname, "..") }).toString().trim();
  } catch {
    return "unknown";
  }
}

const BUILD = `${gitCommit().slice(0, 7)}-${Date.now().toString(36)}`;
const PUBLIC_V = publicHash(path.resolve(__dirname, "public"));

export default defineConfig({
  plugins: [serviceWorker(__dirname, BUILD, PUBLIC_V)],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion()),
    __APP_COMMIT__: JSON.stringify(gitCommit()),
    __APP_BUILD__: JSON.stringify(BUILD),
    __PUBLIC_V__: JSON.stringify(PUBLIC_V),
  },
  server: {
    port: 5173,
    proxy: {
      // dev: forward ws + health to the game server
      "/ws": { target: "ws://localhost:8787", ws: true },
      "/healthz": "http://localhost:8787",
    },
  },
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        index: path.resolve(__dirname, "index.html"),
        controller: path.resolve(__dirname, "controller.html"),
        worldPreview: path.resolve(__dirname, "world-preview.html"),
      },
    },
  },
});