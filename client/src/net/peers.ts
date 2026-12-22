import type { Pose } from "@racer/shared";
import { DirectLink } from "./rtc.js";

/** One simulation step of a player's car, sent straight to the other players. */
export interface DirectCar {
  /** The car's own clock (CarSnapshot.sim). */
  sim: number;
  pose: Pose;
  lap: number;
  boosting: boolean;
}

/** STUN only tells a device its public address; no game data passes through these. */
const ICE: RTCIceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const RETRY_MS = 4000;

interface Peer {
  link: DirectLink;
  /** Smoothed round trip, ms. */
  rtt: number;
  /** Their clock at the last message, and when it came: echoed back to measure the round trip. */
  theirs: number;
  gotAt: number;
  /** Everything our car ever pushed theirs (world m/s). Running totals: a lost message loses nothing. */
  gave: [number, number];
  /** Their total for us, as far as it has been applied. */
  took: [number, number] | null;
}

/**
 * Direct connections between the players of a room. Through the server a car's
 * position takes a trip to the data centre and back; directly it takes a few ms
 * on the same Wi-Fi. The server stays in charge and keeps sending everything,
 * so a network that blocks direct connections only means the old latency.
 */
export class PeerMesh {
  private peers = new Map<string, Peer>();
  private myId = "";

  constructor(
    private readonly signal: (to: string, data: string) => void,
    private readonly onCar: (id: string, car: DirectCar, rttMs: number) => void,
    private readonly onPush: (id: string, dvx: number, dvz: number) => void
  ) {
    setInterval(() => {
      for (const [id, p] of this.peers) if (this.offers(id) && p.link.failed) p.link.offer();
    }, RETRY_MS);
  }

  /** Open links and people to connect to, for the debug overlay. */
  get status(): { open: number; total: number; rtt: number } {
    const open = [...this.peers.values()].filter((p) => p.link.open);
    return { open: open.length, total: this.peers.size, rtt: Math.max(0, ...open.map((p) => p.rtt)) };
  }

  /** Connect to exactly these players. */
  sync(myId: string, ids: string[]): void {
    this.myId = myId;
    for (const [id, p] of this.peers)
      if (!ids.includes(id)) {
        p.link.close();
        this.peers.delete(id);
      }
    for (const id of ids) {
      if (id === myId || this.peers.has(id)) continue;
      this.add(id);
      if (this.offers(id)) this.peers.get(id)!.link.offer();
      else this.signal(id, "hello"); // they start (again, if this page was refreshed)
    }
  }

  receive(from: string, data: string): void {
    const p = this.peers.get(from);
    if (!p) return;
    if (data === "hello") {
      if (this.offers(from)) p.link.offer();
    } else p.link.receive(data);
  }

  /** Our car pushed theirs. */
  pushed(id: string, dvx: number, dvz: number): void {
    const p = this.peers.get(id);
    if (!p) return;
    p.gave[0] += dvx;
    p.gave[1] += dvz;
  }

  send(c: DirectCar): void {
    const now = performance.now();
    for (const p of this.peers.values())
      if (p.link.open)
        p.link.send(JSON.stringify([Math.round(c.sim), c.lap, c.boosting ? 1 : 0, Math.round(now), p.gotAt ? Math.round(p.theirs + now - p.gotAt) : 0, +p.gave[0].toFixed(2), +p.gave[1].toFixed(2), ...c.pose]));
  }

  /** One side of each pair starts the connection. */
  private offers(id: string): boolean {
    return this.myId < id;
  }

  private add(id: string): void {
    const p: Peer = {
      rtt: 0, theirs: 0, gotAt: 0, gave: [0, 0], took: null,
      link: new DirectLink((data) => this.signal(id, data), (data) => this.take(id, p, data), undefined, ICE),
    };
    this.peers.set(id, p);
  }

  private take(id: string, p: Peer, data: string): void {
    let m: number[];
    try { m = JSON.parse(data) as number[]; } catch { return; }
    if (!Array.isArray(m) || m.length !== 14 || !m.every(Number.isFinite)) return;
    const [sim, lap, boost, sent, echo, gx, gz, ...pose] = m;
    // the first message only sets the starting point (their page may have been refreshed)
    const [dx, dz] = p.took ? [gx - p.took[0], gz - p.took[1]] : [0, 0];
    p.took = [gx, gz];
    if (Math.hypot(dx, dz) > 0.05) this.onPush(id, dx, dz);
    p.gotAt = performance.now();
    p.theirs = sent;
    if (echo) {
      const rtt = Math.max(0, Math.min(1000, p.gotAt - echo));
      p.rtt = p.rtt ? p.rtt + (rtt - p.rtt) * 0.1 : rtt;
    }
    if (p.rtt) this.onCar(id, { sim, lap, boosting: !!boost, pose: pose as unknown as Pose }, p.rtt);
  }
}
