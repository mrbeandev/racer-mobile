import { randomBytes } from "node:crypto";
import type { ClientMsg, Peer, ServerMsg } from "@racer/shared";
import { makeCode } from "./rooms/manager.js";

interface Pair {
  code: string;
  key: string;
  /** The game page; null while it reloads or reconnects. */
  host: Peer | null;
  phone: Peer | null;
  lastSeen: number;
}

const KEEP_MS = 30 * 60 * 1000;
const send = (p: Peer | null, m: ServerMsg) => {
  if (p && p.readyState === p.OPEN) p.send(JSON.stringify(m));
};
const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);

/**
 * Pairs a phone with a game page and relays between them. Independent of
 * rooms: a pair survives either side dropping, so a phone that slept or a
 * refreshed page simply comes back.
 */
export class Pairing {
  private pairs = new Map<string, Pair>();
  private bySocket = new Map<Peer, Pair>();

  /** Returns false for messages that are not about pairing. */
  handle(ws: Peer, msg: ClientMsg, now = Date.now()): boolean {
    const mine = this.bySocket.get(ws);
    if (mine) mine.lastSeen = now;
    switch (msg.t) {
      case "pair": {
        this.sweep(now);
        let p = typeof msg.code === "string" ? this.pairs.get(msg.code) : undefined;
        if (!p || p.key !== msg.key) {
          if (mine?.host === ws) p = mine; // asked twice: same code
          else {
            p = { code: makeCode(4, this.pairs), key: randomBytes(12).toString("hex"), host: null, phone: null, lastSeen: now };
            this.pairs.set(p.code, p);
          }
        }
        p.host = ws;
        p.lastSeen = now;
        this.bySocket.set(ws, p);
        send(ws, { t: "pairCode", code: p.code, key: p.key });
        send(ws, { t: "ctlStatus", connected: !!p.phone });
        send(p.phone, { t: "ctl_ok" }); // the phone renews its direct link
        return true;
      }
      case "ctl_join": {
        const p = typeof msg.code === "string" ? this.pairs.get(msg.code.trim().toUpperCase()) : undefined;
        if (!p) {
          send(ws, { t: "error", message: "Code not found. Check the code on the game screen." });
          return true;
        }
        if (p.phone && p.phone !== ws) {
          this.bySocket.delete(p.phone);
          send(p.phone, { t: "error", message: "Another phone took over" });
        }
        p.phone = ws;
        p.lastSeen = now;
        this.bySocket.set(ws, p);
        send(ws, { t: "ctl_ok" });
        send(p.host, { t: "ctlStatus", connected: true });
        return true;
      }
      case "ctl_input":
        if (mine?.phone === ws)
          send(mine.host, {
            t: "ctl_input", n: num(msg.n, 0, Number.MAX_SAFE_INTEGER), steer: num(msg.steer, -1, 1), analog: !!msg.analog,
            throttle: num(msg.throttle, 0, 1), brake: num(msg.brake, 0, 1), handbrake: !!msg.handbrake, nitro: !!msg.nitro, reset: !!msg.reset,
          });
        return true;
      case "rtc":
        if (mine && typeof msg.data === "string") send(mine.phone === ws ? mine.host : mine.phone, { t: "rtc", data: msg.data });
        return true;
    }
    return false;
  }

  close(ws: Peer): void {
    const p = this.bySocket.get(ws);
    if (!p) return;
    this.bySocket.delete(ws);
    if (p.phone === ws) {
      p.phone = null;
      send(p.host, { t: "ctlStatus", connected: false });
    }
    if (p.host === ws) p.host = null;
  }

  private sweep(now: number): void {
    for (const [code, p] of this.pairs) if (!p.host && !p.phone && now - p.lastSeen > KEEP_MS) this.pairs.delete(code);
  }
}
