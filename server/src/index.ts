import http from "node:http";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import {
  PROTOCOL_VERSION,
  TICK_HZ,
  MAX_HUMANS,
  MAX_PLAYERS,
  packSnapshot,
  type Pose,
  EMPTY_INPUT,
  InputQueue,
  type Room,
  liveryIndex,
  isClientMsg,
  type ClientMsg,
  type GameMode,
} from "@racer/shared";
import { RoomManager } from "./rooms/manager.js";
import { Pairing } from "./pairing.js";

const PORT = Number(process.env.PORT ?? 8787);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(__dirname, "../../client/dist");

const manager = new RoomManager();
const roomsBySocket = new Map<WebSocket, { roomCode: string; playerId: string }>();
const pairing = new Pairing();
/** Seat secrets, by player. */
const seatTokens = new WeakMap<object, string>();
/** Bound on memory if someone keeps creating rooms. */
const MAX_ROOMS = 500;
/** Disconnected players stay in their room for this long so a page refresh can reconnect. */
const DISCONNECT_GRACE_MS = 15_000;
const pendingRemovals = new Map<string, ReturnType<typeof setTimeout>>();

function removalKey(roomCode: string, playerId: string): string {
  return `${roomCode}:${playerId}`;
}

function scheduleRemoval(roomCode: string, playerId: string): void {
  const key = removalKey(roomCode, playerId);
  const prev = pendingRemovals.get(key);
  if (prev) clearTimeout(prev);
  pendingRemovals.set(
    key,
    setTimeout(() => {
      pendingRemovals.delete(key);
      const room = manager.rooms.get(roomCode);
      const player = room?.players.get(playerId);
      if (room && player && !player.ws) {
        room.removePlayer(playerId);
      }
    }, DISCONNECT_GRACE_MS)
  );
}

function cancelRemoval(roomCode: string, playerId: string): void {
  const key = removalKey(roomCode, playerId);
  const prev = pendingRemovals.get(key);
  if (prev) {
    clearTimeout(prev);
    pendingRemovals.delete(key);
  }
}

function joinedPayload(room: Room, playerId: string) {
  return {
    t: "joined" as const,
    protocolVersion: PROTOCOL_VERSION,
    playerId,
    token: seatTokens.get(room.players.get(playerId)!),
    roomCode: room.code,
    trackId: room.trackId,
    players: room.playerList(),
    hostId: [...room.players.values()].find((p) => p.host)?.id ?? "",
    mode: room.mode,
    phase: room.phase,
    raceStartedAt: room.raceStartedAt || undefined,
  };
}

// ---- HTTP: health + static client (prod) ----
const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
};

/** Repo-root logs/ (git-ignored). */
const TELEMETRY_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../logs");

/** Async on purpose: a busy disk must not stall the race loop. */
async function writeTelemetry(line: string): Promise<void> {
  const file = path.join(TELEMETRY_DIR, "telemetry.jsonl");
  try {
    await fs.promises.mkdir(TELEMETRY_DIR, { recursive: true });
    // public endpoint: cap the log (rotate once at 20 MB) so it can't fill the disk
    const size = await fs.promises.stat(file).then((st) => st.size, () => 0);
    if (size > 20 * 1024 * 1024) await fs.promises.rename(file, file + ".1");
    await fs.promises.appendFile(file, line);
  } catch {
    /* telemetry is best effort */
  }
}

/* ── Version / build info for /health ─────────────────────── */

const REPO_ROOT = path.resolve(__dirname, "../..");
const STARTED_AT = new Date();

function readPkgVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as { version?: string };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/** Current git HEAD on disk (full SHA), or "unknown" outside a git checkout. */
function readGitHead(): string {
  try {
    const gitDir = path.join(REPO_ROOT, ".git");
    const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (head.startsWith("ref: ")) {
      const ref = head.slice(5).trim();
      try {
        return fs.readFileSync(path.join(gitDir, ref), "utf8").trim();
      } catch {
        /* packed ref */
      }
      try {
        const packed = fs.readFileSync(path.join(gitDir, "packed-refs"), "utf8");
        for (const line of packed.split("\n")) {
          const [sha, name] = line.trim().split(" ");
          if (name === ref && sha) return sha;
        }
      } catch {
        /* ignore */
      }
      return "unknown";
    }
    return /^[0-9a-f]{7,40}$/i.test(head) ? head : "unknown";
  } catch {
    return "unknown";
  }
}

const APP_VERSION = readPkgVersion();
// commit loaded into this process at startup; compared with git HEAD on disk at
// /health time to flag a deploy that rebuilt/updated files but didn't restart
const LOADED_COMMIT = readGitHead();

function clientAssetName(): string | null {
  try {
    const html = fs.readFileSync(path.join(CLIENT_DIST, "index.html"), "utf8");
    const m = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function healthPayload() {
  const diskHead = readGitHead();
  return {
    ok: true,
    name: "racer",
    version: APP_VERSION,
    commit: LOADED_COMMIT,
    head: diskHead,
    stale: diskHead !== "unknown" && LOADED_COMMIT !== diskHead,
    startedAt: STARTED_AT.toISOString(),
    uptimeSec: Math.round(process.uptime()),
    clientAsset: clientAssetName(),
    rooms: manager.rooms.size,
    /** Longest gap between race ticks in the last minute (33 = perfect): host stalls. */
    worstTickGapMs: Math.max(tickGap.prev, tickGap.cur),
    node: process.version,
  };
}

const server = http.createServer((req, res) => {
  if (req.url === "/telemetry" && req.method === "POST") {
    // client performance reports -> logs/telemetry.jsonl (one JSON object per line)
    let body = "";
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= 64 * 1024) body += chunk.toString("utf8");
    });
    req.on("end", () => {
      res.writeHead(204).end();
      if (size > 64 * 1024) return;
      try {
        const rec = JSON.parse(body) as Record<string, unknown>;
        // behind a reverse proxy the socket peer is 127.0.0.1: prefer the proxy headers
        rec.ip = String(req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
        rec.at = new Date().toISOString();
        void writeTelemetry(JSON.stringify(rec) + "\n");
      } catch {
        /* ignore malformed */
      }
    });
    return;
  }
  if (req.url === "/healthz" || req.url === "/health" || req.url?.startsWith("/health?") || req.url?.startsWith("/healthz?")) {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(healthPayload()));
    return;
  }

  // LAN address endpoint — first non-internal IPv4 with port
  if (req.url === "/lan") {
    // only for someone on this computer (testing with a phone); nobody else needs the server's address
    const lanUrl = /^(localhost|127\.0\.0\.1)(:|$)/.test(req.headers.host ?? "") ? getLanUrl(PORT) : null;
    if (lanUrl) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ url: lanUrl }));
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ url: null }));
    }
    return;
  }

  // static files (prod). Path-traversal safe.
  let urlPath: string;
  try {
    urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (urlPath.includes("\0")) {
    res.writeHead(400).end();
    return;
  }
  const filePath = path.normalize(path.join(CLIENT_DIST, urlPath));
  if (filePath !== CLIENT_DIST && !filePath.startsWith(CLIENT_DIST + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // a missing file is an error, not the home page: an app update would save that page as the file
      if (path.extname(filePath)) {
        res.writeHead(404, { "cache-control": "no-store" }).end();
        return;
      }
      // SPA fallback (/, /room/<code>)
      fs.readFile(path.join(CLIENT_DIST, "index.html"), (err2, html) => {
        if (err2) {
          res.writeHead(404).end("client not built — run npm run build -w client");
        } else {
          res.writeHead(200, { "content-type": "text/html", "cache-control": "no-cache" }).end(html);
        }
      });
      return;
    }
    const ext = path.extname(filePath);
    // hashed bundles and ?v= files never change; pages and the app files revalidate
    const cache = urlPath.startsWith("/assets/") || req.url?.includes("?v=")
      ? "public, max-age=31536000, immutable"
      : ext === ".html" || ext === ".webmanifest" || urlPath === "/sw.js" ? "no-cache" : "public, max-age=86400";
    res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream", "cache-control": cache }).end(data);
  });
});

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 16 * 1024 });

// keep idle lobbies open through the proxy, and notice connections that died silently
const alive = new WeakSet<WebSocket>();
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) ws.terminate();
    alive.delete(ws);
    ws.ping();
  }
}, 20_000);

wss.on("connection", (ws) => {
  alive.add(ws);
  ws.on("pong", () => alive.add(ws));
  let joined = false;

  ws.on("message", (raw) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!isClientMsg(msg)) return;
    if (msg.t === "join" && (typeof msg.name !== "string" || !isOptString(msg.roomCode) || !isOptString(msg.trackId))) return;
    if (pairing.handle(ws, msg)) return;

    if (msg.t === "join") {
      if (joined) return; // one join per socket
      const mode: GameMode = msg.mode === "solo" || msg.mode === "vsai" ? msg.mode : "multi";
      const botsCount = Math.min(MAX_PLAYERS - 1, typeof msg.bots === "number" ? msg.bots : 5);
      const wantedCode = msg.roomCode?.trim().toUpperCase();
      let room: Room | undefined;

      if (wantedCode) {
        // joining / reconnecting to an existing room (room code or /room/<CODE> URL)
        room = manager.rooms.get(wantedCode);
        if (!room) {
          ws.send(JSON.stringify({ t: "error", message: `Room ${wantedCode} not found` }));
          return;
        }
        // refresh/drop reconnect: the page sends back the secret it was given
        const existing = typeof msg.token === "string" ? [...room.players.values()].find((p) => seatTokens.get(p) === msg.token) : undefined;
        if (existing && !existing.bot) {
          cancelRemoval(room.code, existing.id);
          joined = true;
          const oldWs = existing.ws as WebSocket | null;
          if (oldWs && oldWs !== ws) {
            roomsBySocket.delete(oldWs);
            oldWs.close();
          }
          existing.ws = ws;
          existing.lastInputAt = 0; // stale input check => coast until the new page sends input
          existing.input = { ...EMPTY_INPUT };
          existing.steps = null;
          roomsBySocket.set(ws, { roomCode: room.code, playerId: existing.id });
          ws.send(JSON.stringify(joinedPayload(room, existing.id)));
          room.broadcastLobby(); // no longer shown as away
          if (room.phase === "countdown") {
            ws.send(JSON.stringify({ t: "countdown", seconds: room.countdownRemainingSeconds() }));
          } else if (room.phase === "finished") {
            room.sendResults(existing.id);
          }
          return;
        }
        // solo and vsai rooms are private
        if (["solo", "vsai"].includes(room.mode) && mode !== room.mode) {
          ws.send(JSON.stringify({ t: "error", message: "That room is private" }));
          return;
        }
        if (room.phase !== "lobby") {
          ws.send(JSON.stringify({ t: "error", message: "Race already started" }));
          return;
        }
        if (room.isFull) {
          ws.send(JSON.stringify({ t: "error", message: `Room is full (${MAX_HUMANS} players)` }));
          return;
        }
      } else {
        // fresh room for every game session (solo / vsai / multiplayer)
        if (manager.rooms.size >= MAX_ROOMS) {
          ws.send(JSON.stringify({ t: "error", message: "The server is full, try again later" }));
          return;
        }
        room = manager.getOrCreate(undefined, msg.trackId, mode);
        const fresh = room;
        const broadcast = fresh.broadcast.bind(fresh);
        fresh.broadcast = (m) => (m.t === "snapshot" ? sendSnapshot(fresh, JSON.stringify(packSnapshot(m))) : broadcast(m));
        if (mode === "vsai") {
          for (let i = 0; i < botsCount; i++) {
            if (!room.addBotFromPool(typeof msg.level === "number" ? msg.level : 1)) break;
          }
        }
      }

      if (!room || room.isFull) {
        ws.send(JSON.stringify({ t: "error", message: "No open rooms" }));
        return;
      }
      joined = true;
      const playerId = randomId();
      seatTokens.set(room.addPlayer(playerId, msg.name, ws, false, liveryIndex(msg.car)), randomBytes(16).toString("hex"));
      roomsBySocket.set(ws, { roomCode: room.code, playerId });
      ws.send(JSON.stringify(joinedPayload(room, playerId)));
      room.broadcastLobby();
      return;
    }

    const ctx = roomsBySocket.get(ws);
    if (!ctx) return;
    const room = manager.rooms.get(ctx.roomCode);
    if (!room) return;
    const player = room.players.get(ctx.playerId);
    if (!player) return;

    if (msg.t === "input") {
      player.lastInputAt = Date.now();
      const input = {
        steer: clamp(msg.steer, -1, 1),
        throttle: clamp(msg.throttle, 0, 1),
        brake: clamp(msg.brake, 0, 1),
        handbrake: !!msg.handbrake,
        nitro: !!msg.nitro,
        reset: !!msg.reset,
      };
      if (Number.isSafeInteger(msg.seq)) (player.steps ??= new InputQueue()).push(msg.seq, input, readPose(msg.pose));
      else player.input = input;
    } else if (msg.t === "peer") {
      const to = typeof msg.to === "string" ? room.players.get(msg.to)?.ws : null;
      if (to && to.readyState === to.OPEN && typeof msg.data === "string") to.send(JSON.stringify({ t: "peer", from: player.id, data: msg.data }));
    } else if (msg.t === "start") {
      if (player.host && room.mode !== "multi") room.startCountdown();
    } else if (msg.t === "ready") {
      room.setReady(player.id, !!msg.on);
    } else if (msg.t === "car") {
      room.setCar(player.id, msg.car);
    } else if (msg.t === "rematch") {
      if (player.host) room.mode === "multi" ? room.backToLobby() : room.rematch();
    } else if (msg.t === "leave") {
      roomsBySocket.delete(ws);
      player.ws = null;
      room.removePlayer(player.id);
    }
  });

  ws.on("close", () => {
    const ctx = roomsBySocket.get(ws);
    if (ctx) {
      roomsBySocket.delete(ws);
      // keep the player (and their car) for a short grace period so a page
      // refresh reconnects to the same seat instead of losing the race
      const room = manager.rooms.get(ctx.roomCode);
      const player = room?.players.get(ctx.playerId);
      if (room && player && player.ws === ws) {
        player.ws = null;
        player.lastInputAt = 0;
        room.setReady(player.id, false); // a race must not start without them
        if (room.phase === "lobby") room.broadcastLobby();
        scheduleRemoval(ctx.roomCode, ctx.playerId);
      }
    }
    pairing.close(ws);
  });
});

// ---- global game loop: one timer for all rooms ----
// Fixed 1/TICK_HZ simulation steps (identical to the client's prediction
// step). When the host stalls and timers fire late, catch up with up to
// MAX_CATCHUP_STEPS extra steps but broadcast only one snapshot for the batch,
// so the authoritative clock stays aligned with wall time.
const DT = 1 / TICK_HZ;
const MAX_CATCHUP_STEPS = 60; // 2 s: players keep driving through a host stall
let lastTickAt = Date.now();
let tickAccum = 0;
const tickGap = { cur: 0, prev: 0, since: Date.now() };
setInterval(() => {
  const realNow = Date.now();
  tickAccum += Math.max(0, (realNow - lastTickAt) / 1000);
  tickGap.cur = Math.max(tickGap.cur, realNow - lastTickAt);
  if (realNow - tickGap.since > 30_000) {
    tickGap.prev = tickGap.cur;
    tickGap.cur = 0;
    tickGap.since = realNow;
  }
  lastTickAt = realNow;
  let steps = 0;
  while (tickAccum >= DT - 1e-4 && steps < MAX_CATCHUP_STEPS) {
    tickAccum -= DT;
    steps++;
  }
  if (tickAccum > DT) tickAccum = DT; // drop excess backlog after a very long stall
  for (let i = 1; i <= steps; i++) {
    const stepNow = realNow - Math.round((steps - i) * DT * 1000 + tickAccum * 1000);
    const isLast = i === steps;
    for (const room of manager.rooms.values()) room.update(DT, stepNow, isLast);
    if (isLast) manager.gc();
  }
}, DT * 1000);

server.listen(PORT, () => {
  console.log(`[racer] server listening on :${PORT} (ws path /ws) v${APP_VERSION} commit ${LOADED_COMMIT.slice(0, 7)}`);
});

const readPose = (v: unknown): Pose | undefined =>
  Array.isArray(v) && v.length === 7 && v.every((n) => typeof n === "number" && Number.isFinite(n)) ? (v as Pose) : undefined;

/** One snapshot, encoded once for everybody; a connection that can't keep up skips some. */
function sendSnapshot(room: Room, data: string): void {
  for (const p of room.players.values()) {
    const ws = p.ws as WebSocket | null;
    if (ws && ws.readyState === ws.OPEN && ws.bufferedAmount < 8192) ws.send(data);
  }
}

const isOptString = (v: unknown): boolean => v === undefined || typeof v === "string";

function clamp(n: unknown, lo: number, hi: number): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : 0;
}

let idCounter = 0;
function randomId(): string {
  return `p${Date.now().toString(36)}${(idCounter++).toString(36)}`;
}

// ---- LAN address helper ----

const INTERNAL_PREFIXES = ["10.", "192.168.", "172.16.", "172.17.", "172.18.", "172.19.",
  "172.20.", "172.21.", "172.22.", "172.23.", "172.24.", "172.25.", "172.26.",
  "172.27.", "172.28.", "172.29.", "172.30.", "172.31."];

function isInternal(ip: string): boolean {
  if (ip === "127.0.0.1" || ip === "::1" || ip.startsWith("fe80::")) return true;
  for (const prefix of INTERNAL_PREFIXES) {
    if (ip.startsWith(prefix)) return true;
  }
  return false;
}

/** Return the first non-internal IPv4 address, or null. */
function getFirstNonInternalIPv4(): string | null {
  const interfaces = os.networkInterfaces();
  // prefer a real Wi-Fi/Ethernet LAN address (192.168.x / 172.16-31.x / 10.x on
  // wl*/en*/eth*) over VPN (tailscale 100.64/10) and docker bridges
  const cands: { ip: string; score: number }[] = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const a of addrs ?? []) {
      if (a.internal || a.family !== "IPv4") continue;
      if (/^(docker|br-|veth|virbr|tailscale|tun|wg|zt)/.test(name)) continue;
      let score = /^(wl|en|eth)/.test(name) ? 2 : 1;
      if (a.address.startsWith("192.168.")) score += 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address) || a.address.startsWith("10.")) score += 1;
      cands.push({ ip: a.address, score });
    }
  }
  cands.sort((x, y) => y.score - x.score);
  if (cands.length) return cands[0].ip;
  for (const _addrs of Object.values(interfaces)) {
    if (!_addrs) continue;
    for (const addr of _addrs) {
      if (addr.internal) continue;
      // Only IPv4
      if (addr.family !== "IPv4") continue;
      if (!isInternal(addr.address)) return addr.address;
    }
  }
  return null;
}

function getLanUrl(port: number): string | null {
  const ip = getFirstNonInternalIPv4();
  if (!ip) return null;
  return `http://${ip}:${port}`;
}
