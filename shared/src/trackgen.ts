// Seeded procedural track generation. Star-shaped radial control points
// (single radius per angle) so loops can never self-intersect.
import type { TrackDef } from "./track.js";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hand-picked seeds worth playing; any integer seed works via `proc-<seed>`. */
export const PROCEDURAL_TRACKS: { id: string; name: string }[] = [
  { id: "proc-1042", name: "Alpine Loop #1042" },
  { id: "proc-2077", name: "Meadow Ring #2077" },
  { id: "proc-3311", name: "Timber Pass #3311" },
];

export function isProcTrack(id: string): boolean {
  return id.startsWith("proc-");
}

const cache = new Map<string, TrackDef>();

export function generateProcTrack(id: string): TrackDef {
  const hit = cache.get(id);
  if (hit) return hit;
  const seed = parseInt(id.slice(5), 10) || 1;
  const rng = mulberry32(seed);

  const count = 12 + Math.floor(rng() * 5); // 12-16 control points
  const base = 125 + rng() * 55;
  const w1 = 2 + Math.floor(rng() * 3); // radial wobble frequencies
  const w2 = 1 + Math.floor(rng() * 3);
  const phase1 = rng() * Math.PI * 2;
  const phase2 = rng() * Math.PI * 2;

  const points: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const r =
      base +
      Math.sin(angle * w1 + phase1) * 30 +
      Math.cos(angle * w2 + phase2) * 22 +
      (rng() - 0.5) * 26;
    points.push([Math.cos(angle) * r, Math.sin(angle) * r]);
  }

  const named = PROCEDURAL_TRACKS.find((t) => t.id === id);
  // two straights: long enough for a jump
  const kink = (i: number) => {
    const p = (k: number) => points[(i + k + count) % count];
    const dir = (a: number[], b: number[]) => Math.atan2(b[0] - a[0], b[1] - a[1]);
    const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
    const d = dir(p(0), p(3));
    return Math.max(turn(dir(p(-1), p(0)), d), turn(d, dir(p(3), p(4))));
  };
  const starts = Array.from({ length: count - 5 }, (_, i) => i + 1).sort((a, b) => kink(a) - kink(b));
  const second = starts.find((i) => Math.abs(i - starts[0]) >= 5) ?? starts[0];
  for (const i of [starts[0], second]) {
    const a = points[i], b = points[(i + 3) % count];
    for (const k of [1, 2]) points[i + k] = [a[0] + ((b[0] - a[0]) * k) / 3, a[1] + ((b[1] - a[1]) * k) / 3];
  }

  // hills: a few summed waves, always at least 2 m up
  const h1 = rng() * Math.PI * 2, h2 = rng() * Math.PI * 2;
  const heights = points.map((_, i) => {
    const a = (i / count) * Math.PI * 2;
    return Math.round((10 + 6 * Math.sin(a * 2 + h1) + 2.5 * Math.sin(a * 3 + h2)) * 10) / 10;
  });
  const def: TrackDef = {
    id,
    heights,
    ramps: [1.3, 1.2],
    about: named ? "Fast hills through the forest" : undefined,
    name: named?.name ?? `Loop #${seed}`,
    points,
    halfWidth: 7,
    checkpoints: 12,
    laps: 3,
  };
  cache.set(id, def);
  return def;
}