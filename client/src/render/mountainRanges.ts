// The three mountain range layers (near -> far). Tuning lives here; geometry in
// mountainGen.ts, colour in world.ts (paintMountainFaces). Each range is one
// closed ring heightfield around the world centre.
import type { RangeSpec } from "./mountainGen.js";

export interface RangeLayer extends Omit<RangeSpec, "seed"> {
  name: string;
  seedOffset: number;
  /** Albedo haze toward the far/fog colour (atmospheric perspective). */
  haze: number;
  /** Pale summit cap on faces whose top vertex is above this fraction of height (0 = none). */
  capAbove: number;
}

export const MTN_RANGES: RangeLayer[] = [
  {
    name: "mtn-near",
    rInner: 760,
    rOuter: 1000,
    height: 200,
    segments: 220,
    rows: 14,
    ridgeScale: 140,
    massifScale: 260,
    saddleDepth: 0.55,
    jitter: 0.3,
    seedOffset: 101,
    haze: 0.22,
    capAbove: 0.74,
  },
  {
    name: "mtn-mid",
    rInner: 900,
    rOuter: 1180,
    height: 165,
    segments: 240,
    rows: 12,
    ridgeScale: 170,
    massifScale: 320,
    saddleDepth: 0.5,
    jitter: 0.3,
    seedOffset: 211,
    haze: 0.48,
    capAbove: 0.82,
  },
  {
    name: "mtn-far",
    rInner: 1080,
    rOuter: 1380,
    height: 135,
    segments: 260,
    rows: 10,
    ridgeScale: 200,
    massifScale: 380,
    saddleDepth: 0.45,
    jitter: 0.3,
    seedOffset: 307,
    haze: 0.7,
    capAbove: 0,
  },
];
