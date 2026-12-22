import { mulberry32 } from "./trackgen.js";
import type { TrackRuntime } from "./trackRuntime.js";
import type { CarInput, CarState } from "./physics.js";
import { PHYSICS } from "./tuning.js";

export const BOT_NAMES = [
  "K. MORI", "J. VANCE", "T. CHEN", "A. ROSSI", "L. OKAFOR",
  "M. SILVA", "R. IVANOV", "S. PATEL", "E. NOVAK", "D. KIM",
];

/** Clamp value to [lo, hi]. */
function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

export const BOT_LEVELS = ["Easy", "Medium", "Hard"] as const;

/** Pace (0..1) of a bot for a difficulty level; `spread` 0..1 varies drivers within it. */
export function botPace(level: number, spread: number): number {
  const base = [0.1, 0.45, 0.8][level] ?? 0.45;
  return base + spread * 0.2;
}

export interface BotDriverOptions {
  /** 0 = Sunday driver, 1 = close to the limit of the car. */
  pace?: number;
}

/**
 * Autonomous bot driver. Deterministic given a seed.
 * Uses pure-pursuit steering on track centreline samples with lateral wander.
 */
export class BotDriver {
  private rnd: () => number;
  private track: TrackRuntime;
  readonly pace: number;
  private laneOffset: number;       // metres offset from centreline
  private wanderPhase: number;      // phase for lateral wandering noise
  private stuckSinceMs: number = 0;  // ms since we first detected being stuck
  private reverseUntilMs = 0;
  private reverseSteer = 0;
  private _bestIdx: number | undefined;
  private boosting = false;
  /** Mean distance between centreline samples, m. */
  private spacing: number;
  /** 1/radius at every sample, measured over ~9 m each side (neighbours alone are too noisy). */
  private curvature: Float32Array;

  constructor(track: TrackRuntime, options: BotDriverOptions = {}) {
    this.track = track;
    this.pace = clamp(options.pace ?? 0.5, 0, 1);
    // seeded from the pace: the same bot always drives the same way
    this.rnd = mulberry32(Math.round(this.pace * 1e6) + 1);
    this.laneOffset = (this.rnd() * 2 - 1) * (track.def.halfWidth * 0.5);
    this.wanderPhase = this.rnd() * Math.PI * 2;
    const P = track.samples;
    const n = P.length;
    let len = 0;
    for (let i = 0; i < n; i++) len += Math.hypot(P[(i + 1) % n][0] - P[i][0], P[(i + 1) % n][1] - P[i][1]);
    this.spacing = len / n;
    const w = Math.max(1, Math.round(9 / this.spacing));
    this.curvature = Float32Array.from(P, (c, i) => {
      const a = P[(i - w + n) % n];
      const b = P[(i + w) % n];
      const d1 = Math.atan2(c[0] - a[0], c[1] - a[1]);
      const d2 = Math.atan2(b[0] - c[0], b[1] - c[1]);
      const turn = Math.abs(Math.atan2(Math.sin(d2 - d1), Math.cos(d2 - d1)));
      return turn / ((Math.hypot(c[0] - a[0], c[1] - a[1]) + Math.hypot(b[0] - c[0], b[1] - c[1])) / 2 || 1);
    });
  }

  /** Car input for one tick. Called before stepCar. */
  input(car: CarState, dt: number, nowMs: number, others: readonly CarState[] = []): CarInput {
    const spd = Math.abs(car.speed);
    const samples = this.track.samples;
    const halfW = this.track.def.halfWidth;
    const n = samples.length;

    // forward-search nearest sample (from previous best, up to 200 ahead)
    // (the whole loop the first time, or after being moved)
    const known = this._bestIdx;
    const lost = known === undefined || Math.hypot(samples[known][0] - car.x, samples[known][1] - car.z) > 40;
    const from = lost ? 0 : known;
    let bestI = from;
    let bestD = Infinity;
    for (let i = from; i < from + (lost ? n : 40); i++) {
      const s = samples[i % n];
      const d = (s[0] - car.x) ** 2 + (s[1] - car.z) ** 2;
      if (d < bestD) {
        bestD = d;
        bestI = i % n;
      }
    }
    this._bestIdx = bestI;

    // lateral wander
    this.wanderPhase += dt * 0.35;
    const wanderAmt = 0.12 + 0.1 * (1 - this.pace);
    this.laneOffset += Math.sin(this.wanderPhase) * wanderAmt * dt;
    this.laneOffset = clamp(this.laneOffset, -halfW * 0.5, halfW * 0.5);

    // --- target point: pure pursuit ---
    const lookahead = 6 + 0.4 * spd;
    const spacing = this.spacing;
    const targetStep = clamp(lookahead / spacing, 1, n - 1);
    const targetIdx = (bestI + Math.round(targetStep)) % n;
    const [tx, tz] = samples[targetIdx];

    // apply lane offset perpendicular to local track direction
    const nextPt = samples[(targetIdx + 1) % n];
    const segLen = Math.hypot(nextPt[0] - tx, nextPt[1] - tz) || 1;
    const perpX = -(nextPt[1] - tz) / segLen;
    const perpZ = (nextPt[0] - tx) / segLen;
    // overtaking: shift laterally away from cars just ahead (same frame as
    // the lane offset: perp = (-dz, dx) of the local track tangent)
    const [ax, az] = samples[bestI];
    const [bx, bz] = samples[(bestI + 2) % n];
    const tl = Math.hypot(bx - ax, bz - az) || 1;
    const tanX = (bx - ax) / tl, tanZ = (bz - az) / tl;
    let avoid = 0;
    for (const o of others) {
      const rx = o.x - car.x, rz = o.z - car.z;
      const fwd = rx * tanX + rz * tanZ;
      const lat = rx * -tanZ + rz * tanX;
      if (fwd > -1 && fwd < 8 + spd * 0.4 && Math.abs(lat) < 2.8) {
        avoid += (lat >= 0 ? -1 : 1) * (2.8 - Math.abs(lat)) * 1.3;
      }
    }
    const off = clamp(this.laneOffset + avoid, -halfW * 0.75, halfW * 0.75);
    const tpx = tx + perpX * off;
    const tpz = tz + perpZ * off;

    // heading toward target
    const curFx = Math.sin(car.heading);
    const curFz = Math.cos(car.heading);
    const toTx = tpx - car.x;
    const toTz = tpz - car.z;
    const toDist = Math.hypot(toTx, toTz) || 1;
    const targetDirX = toTx / toDist;
    const targetDirZ = toTz / toDist;

    // signed angle via cross product (Y-up, heading CW):
    // cross = fx*tz - fz*tx  — positive means target is to the right
    const cross = curFx * targetDirZ - curFz * targetDirX;
    const dot = curFx * targetDirX + curFz * targetDirZ;
    let angle = Math.atan2(cross, dot);
    if (angle > Math.PI) angle -= 2 * Math.PI;
    if (angle < -Math.PI) angle += 2 * Math.PI;

    // proportional steering
    const steerGain = 2.5;
    let steer = clamp(angle * steerGain, -1, 1);

    // --- speed: the fastest that still lets it brake down to every corner ahead ---
    const grip = 9 + 31 * this.pace; // lateral m/s^2 it dares to use
    const braking = 9 + 6 * this.pace;
    let targetSpeed = PHYSICS.maxSpeed * (0.72 + 0.28 * this.pace);
    let bend = 0;
    const ahead = Math.ceil((20 + (spd * spd) / (2 * braking)) / spacing);
    for (let si = 0; si < ahead; si++) {
      const k = this.curvature[(bestI + si) % n];
      if (si * spacing < 45 && k > bend) bend = k;
      const corner = (grip / Math.max(k, 1e-4)); // speed^2 through that bend
      targetSpeed = Math.min(targetSpeed, Math.sqrt(corner + 2 * braking * si * spacing));
    }

    let throttle = 0;
    let brake = 0;
    const diff = targetSpeed - spd;

    if (diff > 0) {
      throttle = clamp(0.4 + diff / 4, 0.4, 1);
    } else if (diff < -1.5) {
      brake = clamp(-diff / 6, 0.2, 1);
    }

    // nitro on straights, for the quicker drivers
    const boost = this.pace > 0.4 && bend < 0.012 && spd > 14 && throttle > 0.9 && car.nitro > (this.boosting ? 0.05 : 0.6);
    this.boosting = boost;

    // --- stuck recovery: once triggered, reverse for a fixed 1.3 s (the old
    // version cancelled itself as soon as reverse speed passed 1 m/s, so bots
    // ground against walls at walking pace) ---
    if (nowMs < this.reverseUntilMs) {
      throttle = 0;
      brake = 1;
      steer = this.reverseSteer;
    } else if (spd < 1.5 && throttle > 0) {
      if (this.stuckSinceMs === 0) this.stuckSinceMs = nowMs;
      if (nowMs - this.stuckSinceMs > 1000) {
        this.reverseUntilMs = nowMs + 1300;
        // reversing flips steering, so steer AWAY from the target side
        this.reverseSteer = angle > 0 ? -1 : 1;
        this.stuckSinceMs = 0;
      }
    } else {
      this.stuckSinceMs = 0;
    }

    return {
      steer,
      throttle,
      brake,
      handbrake: false,
      nitro: boost,
    };
  }
}
