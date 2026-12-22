import type { DirectCar } from "../net/peers.js";
import { type TrackRuntime, advanceCar, DEAD_RECKONING_MAX_MS, RENDER_DELAY_MS, type CarSnapshot } from "@racer/shared";

export interface RenderCar {
  id: string;
  x: number;
  z: number;
  heading: number;
  speed: number;
  lap: number;
  pos: number;
  boosting?: boolean;
  /** Sideways slip m/s (drives the drift pose). */
  lateral?: number;
  /** Height above the ground, m. */
  air?: number;
}

/** Recent (sim - arrival) samples used to estimate the best clock mapping. */
const OFFSET_WINDOW = 60; // ~2 s at 30 Hz
/** Upper bound for the interpolation delay added by jitter cover. */
const DELAY_MAX_MS = 200;
/** Bigger clock difference than this (start of the race, a long stall): jump once. */
const OFFSET_RESYNC_MS = 400;
/** Delay for a car that reports directly: one step. */
const DIRECT_DELAY_MS = 35;
/** Without a direct message for this long, the car is back on the server's data. */
const DIRECT_STALE_MS = 500;

/**
 * One car on its own clock. A player's inputs reach the server in bursts, so
 * per snapshot the car may have moved 0, 1 or 4 steps; `sim` says how far its
 * own simulation is, and played back on that clock it moves evenly.
 */
class Track {
  private buf: CarSnapshot[] = [];
  private samples: number[] = [];
  /** sim time = client now + offset, slewed so it never jumps visibly. */
  private offset = 0;
  private jitter = 0;
  private delay = RENDER_DELAY_MS;
  private rendered: RenderCar | null = null;
  yaw = 0;
  private directAt = -Infinity;
  private directRtt = 0;
  private lead = -1;

  get delayMs(): number { return this.delay; }
  get jitterMs(): number { return this.jitter; }
  get newest(): CarSnapshot { return this.buf[this.buf.length - 1]; }

  direct(now: number): boolean {
    return now - this.directAt < DIRECT_STALE_MS;
  }

  /** The same car straight from its player: newer than what the server can have. */
  pushDirect(d: DirectCar, rtt: number, now: number): void {
    if (!this.newest) return;
    this.directAt = now;
    this.directRtt = rtt;
    const [x, z, heading, speed, lateral, air, vy] = d.pose;
    this.push({ ...this.newest, x, z, heading, speed, lateral, air, vy, sim: d.sim, lap: d.lap, boosting: d.boosting }, now);
  }

  /** Seconds from the newest state to the player's present: half a direct round trip, or `viaServer`. */
  leadSec(now: number, viaServer: number, dt: number): number {
    const want = this.direct(now) ? this.directRtt / 2000 : viaServer;
    this.lead = this.lead < 0 ? want : this.lead + (want - this.lead) * (1 - Math.exp(-dt / 0.4)); // packet jitter must not shake it
    return this.lead;
  }

  push(c: CarSnapshot, now: number): void {
    const last = this.newest as CarSnapshot | undefined;
    if (last && c.sim < last.sim - 3000) this.reset(); // a new race
    else if (last && c.sim < last.sim - 5) {
      last.pos = c.pos; // the server repeating what came directly
      return;
    } else if (last && c.sim <= last.sim + 5) {
      if (this.direct(now)) return;
      this.buf[this.buf.length - 1] = c; // on the grid, or no new input yet
      return;
    }
    const prev = this.newest as CarSnapshot | undefined;
    if (prev) {
      const rate = (wrap(c.heading - prev.heading) / (c.sim - prev.sim)) * 1000;
      this.yaw += (rate - this.yaw) * 0.4;
    }
    this.buf.push(c);
    if (this.buf.length > 60) this.buf.shift();

    const sample = c.sim - now;
    this.samples.push(sample);
    if (this.samples.length > OFFSET_WINDOW) this.samples.shift();
    const best = Math.max(...this.samples); // the least delayed arrival
    const diff = best - this.offset;
    if (this.samples.length === 1 || Math.abs(diff) > OFFSET_RESYNC_MS) this.offset = best;
    else this.offset += Math.max(-0.5, Math.min(1, diff));
    // rise fast on a late packet, decay quickly so one stall doesn't linger
    const late = Math.min(200, Math.max(0, best - sample));
    this.jitter = late > this.jitter ? this.jitter + (late - this.jitter) * 0.2 : this.jitter * 0.97;
  }

  private reset(): void {
    this.buf = [];
    this.samples = [];
    this.jitter = this.yaw = 0;
    this.rendered = null;
  }

  sample(now: number, dtMs: number, track: TrackRuntime | null): RenderCar {
    // playback speeds up or slows down by at most 3% to change the delay
    const want = Math.min(DELAY_MAX_MS, (this.direct(now) ? DIRECT_DELAY_MS : RENDER_DELAY_MS) + this.jitter * 1.5);
    const step = Math.max(0.15, dtMs * 0.03);
    this.delay += Math.max(-step, Math.min(step, want - this.delay));
    const t = now + this.offset - this.delay;
    const b = this.buf;
    let i = b.length - 1;
    while (i > 0 && b[i].sim > t) i--;
    let out: RenderCar;
    if (i < b.length - 1 && b[i].sim <= t) out = mix(b[i], b[i + 1], (t - b[i].sim) / (b[i + 1].sim - b[i].sim), track);
    else {
      // before the first state, or past the newest: keep going for a moment
      const ahead = Math.max(0, Math.min(DEAD_RECKONING_MAX_MS, t - b[i].sim)) / 1000;
      out = advanceCar(mix(b[i], b[i], 0), this.yaw, ahead);
    }
    return (this.rendered = this.smooth(out, dtMs / 1000));
  }

  /** A stall ending can move the car further than its speed allows: glide there instead. */
  private smooth(c: RenderCar, dt: number): RenderCar {
    const p = this.rendered;
    if (!p) return c;
    const dx = c.x - p.x, dz = c.z - p.z, dh = wrap(c.heading - p.heading);
    const limit = Math.max(0.6, Math.abs(c.speed) * dt * 1.4 + 0.25);
    if (Math.hypot(dx, dz) <= limit && Math.abs(dh) <= Math.max(0.12, 4.5 * dt)) return c;
    const k = 1 - Math.exp(-dt / 0.09);
    return { ...c, x: p.x + dx * k, z: p.z + dz * k, heading: p.heading + dh * k };
  }
}

/** Buffers server snapshots and draws every car slightly in the past, evenly. */
export class NetState {
  private tracks = new Map<string, Track>();
  private localId = "";
  private last = 0;
  /** For drawing jumps smoothly between two states. */
  track: TrackRuntime | null = null;

  private worst(f: (t: Track) => number): number {
    let v = 0;
    for (const [id, t] of this.tracks) if (id !== this.localId) v = Math.max(v, f(t));
    return v;
  }
  /** Largest interpolation delay / jitter among the opponents, for the debug overlay. */
  get renderDelayMs(): number { return this.worst((t) => t.delayMs); }
  get jitterMs(): number { return this.worst((t) => t.jitterMs); }

  now(): number {
    return performance.now();
  }

  /** Drop everything (reconnect, new race). */
  reset(): void {
    this.tracks.clear();
  }

  setLocalId(id: string) {
    this.localId = id;
  }

  push(msg: { cars: CarSnapshot[] }) {
    const now = this.now();
    for (const id of this.tracks.keys()) if (!msg.cars.some((c) => c.id === id)) this.tracks.delete(id);
    for (const c of msg.cars) {
      let t = this.tracks.get(c.id);
      if (!t) this.tracks.set(c.id, (t = new Track()));
      t.push(c, now);
    }
  }

  pushDirect(id: string, d: DirectCar, rtt: number): void {
    this.tracks.get(id)?.pushDirect(d, rtt, this.now());
  }

  /** Cars for rendering; null when there is no data yet. */
  sample(now: number): RenderCar[] | null {
    if (this.tracks.size === 0) return null;
    const dt = Math.max(1, Math.min(100, now - this.last));
    this.last = now;
    return [...this.tracks.values()].map((t) => t.sample(now, dt, this.track));
  }

  /** Smoothed turn rate of a car, rad/s. */
  yawRate(id: string): number {
    return this.tracks.get(id)?.yaw ?? 0;
  }

  /**
   * Move opponents near the player from interpolation time to the player's
   * present. The predicted car is a round trip ahead, so an opponent drawn in
   * the past sits metres from where contact really happens.
   */
  leadNearby(cars: RenderCar[], me: { x: number; z: number }, leadSec: number, dt: number): RenderCar[] {
    return cars.map((c) => {
      const t = this.tracks.get(c.id);
      if (c.id === this.localId || !t) return c;
      const w = Math.max(0, Math.min(1, (50 - Math.hypot(c.x - me.x, c.z - me.z)) / 25));
      const ahead = Math.max(0, Math.min(0.5, t.leadSec(this.last, leadSec, dt) + t.delayMs / 1000));
      return w > 0 ? advanceCar(c, t.yaw, ahead * w) : c;
    });
  }
}

function mix(a: CarSnapshot, b: CarSnapshot, t: number, track: TrackRuntime | null = null): RenderCar {
  const m = (p: number, q: number) => p + (q - p) * t;
  const near = t < 0.5 ? a : b;
  const x = m(a.x, b.x), z = m(a.z, b.z);
  return {
    id: a.id, x, z, air: track ? track.airBetween(a, b, t, x, z) : near.air, heading: a.heading + wrap(b.heading - a.heading) * t,
    speed: m(a.speed, b.speed), lateral: m(a.lateral, b.lateral), lap: near.lap, pos: near.pos, boosting: near.boosting,
  };
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
