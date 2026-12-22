import { buildScenery, trackSeed, type Scenery } from "./scenery.js";
import { sampleTrack, type TrackDef } from "./track.js";
import { buildCollisionWorld, type CollisionWorld } from "./collision.js";

export interface Checkpoint {
  x: number;
  z: number;
  /** Track direction (unit vector) at this point. */
  dx: number;
  dz: number;
}

/** Precomputed geometry for a track: sampled spline, checkpoints, grid slots. */
export class TrackRuntime {
  readonly def: TrackDef;
  readonly samples: [number, number][];
  readonly checkpoints: Checkpoint[];
  /** Mean Euclidean distance (m) between consecutive checkpoints; used for gap estimates. */
  readonly avgCheckpointSpacing: number;
  /** Deterministic scenery (trees/rocks/rails/signs) — same lists the client renders. */
  readonly scenery: Scenery;
  /** Spatial hash of scenery obstacles for car collision. */
  readonly collision: CollisionWorld;

  constructor(def: TrackDef) {
    this.def = def;
    this.samples = sampleTrack(def);
    this.scenery = buildScenery(this.samples, def.halfWidth, trackSeed(def.id), undefined, def.theme, def);
    this.collision = buildCollisionWorld(this.scenery);
    this.checkpoints = this.buildCheckpoints(def.checkpoints);
    let total = 0;
    for (let i = 0; i < this.checkpoints.length; i++) {
      const a = this.checkpoints[i];
      const b = this.checkpoints[(i + 1) % this.checkpoints.length];
      total += Math.hypot(b.x - a.x, b.z - a.z);
    }
    this.avgCheckpointSpacing = total / this.checkpoints.length;
  }

  /** Height of the drivable surface, ramps included. */
  groundAt(x: number, z: number): number {
    return this.scenery.groundAt(x, z);
  }

  /** Height above the ground between two poses of a car (k 0..1), drawn at (x, z). */
  airBetween(a: { x: number; z: number; air?: number }, b: { x: number; z: number; air?: number }, k: number, x: number, z: number): number {
    if (!a.air && !b.air) return 0;
    const y0 = this.groundAt(a.x, a.z) + (a.air ?? 0);
    const y1 = this.groundAt(b.x, b.z) + (b.air ?? 0);
    return Math.max(0, y0 + (y1 - y0) * k - this.groundAt(x, z));
  }

  private buildCheckpoints(count: number): Checkpoint[] {
    const n = this.samples.length;
    const out: Checkpoint[] = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.floor((i / count) * n) % n;
      const [x, z] = this.samples[idx];
      const [nx, nz] = this.samples[(idx + 1) % n];
      const len = Math.hypot(nx - x, nz - z) || 1;
      out.push({ x, z, dx: (nx - x) / len, dz: (nz - z) / len });
    }
    return out;
  }

  /** Index of the centreline sample closest to a point. */
  nearest(x: number, z: number): number {
    const s = this.samples;
    let best = Infinity;
    let bestI = 0;
    for (let i = 0; i < s.length; i++) {
      const d = (s[i][0] - x) ** 2 + (s[i][1] - z) ** 2;
      if (d < best) {
        best = d;
        bestI = i;
      }
    }
    return bestI;
  }

  /** Nearest point on the spline; returns distance from centerline + arc-length param 0..1. */
  project(x: number, z: number): { dist: number; s: number } {
    const i = this.nearest(x, z);
    const [sx, sz] = this.samples[i];
    return { dist: Math.hypot(sx - x, sz - z), s: i / this.samples.length };
  }

  /** Grid slots behind the start line, alternating sides, following the road. */
  gridSlots(): [number, number, number][] {
    const slots: [number, number, number][] = [];
    const s = this.samples;
    const n = s.length;
    let i = n; // walk backwards from the line (sample 0)
    let walked = 0;
    for (let k = 0; k < 8; k++) {
      const back = 6 + k * 5; // metres behind the line
      while (walked < back) {
        i--;
        walked += Math.hypot(s[(i + 1) % n][0] - s[i][0], s[(i + 1) % n][1] - s[i][1]);
      }
      const [x, z] = s[i];
      const [nx, nz] = s[(i + 1) % n];
      const len = Math.hypot(nx - x, nz - z) || 1;
      const dx = (nx - x) / len;
      const dz = (nz - z) / len;
      const off = (k % 2 === 0 ? -1 : 1) * this.def.halfWidth * 0.45;
      slots.push([x - dz * off, z + dx * off, Math.atan2(dx, dz)]);
    }
    return slots;
  }
}
