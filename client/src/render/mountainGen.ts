// ---------------------------------------------------------------------------
// mountainGen.ts — procedural low-poly mountain ranges (pure math, no three.js)
//
// Each range is ONE closed ring-shaped heightfield around the world centre:
// a polar grid (angle x radius) whose vertices are shared by all neighbouring
// faces. Consequences, by construction:
//   - watertight: no gaps or holes between faces (indexed grid, closed in angle);
//   - no culled faces: every face of a heightfield faces up, and winding is
//     chosen per face from its normal, so nothing can be back-face culled;
//   - no peaks clipping through each other: one surface, one height per point.
// Shape = ring envelope (buried at both edges) x along-ring massif amplitude
// (distinct massifs and saddles) x ridged multifractal noise (sharp ridgelines,
// gullies, notches, secondary summits). Vertex jitter makes facets irregular.
// Output is non-indexed (flat shading) with per-face normals + metadata.
// Validate with tools/mtn-check.ts (no holes, all faces up, closed ring).
// ---------------------------------------------------------------------------
import { clamp01, hash2D, noise2D, smoothstep } from "@racer/shared";

export interface RangeSpec {
  /** Inner / outer radius of the band (m). Both edges are buried at baseY. */
  rInner: number;
  rOuter: number;
  /** Max summit height above y=0 (m). */
  height: number;
  /** Angular segments around the ring and radial rows across it. */
  segments: number;
  rows: number;
  /** Ridge noise wavelength (m): smaller = more, narrower ridges. */
  ridgeScale: number;
  /** Massif wavelength along the ring (m): spacing of distinct mountains. */
  massifScale: number;
  /** 0..1: how deep the saddles between massifs drop. */
  saddleDepth: number;
  /** Fraction of a cell each vertex may be jittered (0..0.45). */
  jitter: number;
  seed: number;
}

export interface RangeGeo {
  /** Non-indexed triangle positions, xyz per vertex (3 vertices per face). */
  positions: Float32Array;
  /** Unit face normals, xyz per face (all have y > 0). */
  faceNormals: Float32Array;
  /** Per face: centroid y, max vertex y. */
  faceHeights: Float32Array;
  faceCount: number;
  /** Highest vertex actually generated. */
  maxY: number;
}

/** Depth the band's inner and outer edges are buried to (under the terrain). */
export const MTN_BASE_Y = -25;

/** Signed value noise in -1..1. */
const snoise = (x: number, z: number, seed: number): number => noise2D(x, z, seed) * 2 - 1;

/**
 * Ridged multifractal (Musgrave): sharp crests where the noise crosses zero,
 * each octave weighted by the previous one so detail concentrates on ridges.
 * Returns ~0..1.
 */
function ridged(x: number, z: number, seed: number, octaves = 5): number {
  let sum = 0;
  let freq = 1;
  let amp = 0.5;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    // rotate each octave a little to hide the value-noise grid axes
    const a = i * 1.37;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const px = (x * ca - z * sa) * freq;
    const pz = (x * sa + z * ca) * freq;
    let s = 1 - Math.abs(snoise(px, pz, seed + i * 31));
    s *= s;
    s *= weight;
    weight = clamp01(s * 1.6);
    sum += s * amp;
    norm += amp;
    freq *= 2.1;
    amp *= 0.5;
  }
  return sum / norm;
}

/** Height of the range at world offset (x, z) from the centre. */
function rangeHeight(spec: RangeSpec, x: number, z: number): number {
  const r = Math.hypot(x, z);
  const t = clamp01((r - spec.rInner) / (spec.rOuter - spec.rInner));
  // ring envelope: 0 at both edges, broad plateau of peaks in the middle,
  // steeper on the inner (viewer) side so the front faces read as cliffs
  const env = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.7);
  // massif amplitude along the ring: low-frequency noise sampled in world
  // space (seamless around the circle) -> distinct mountains + saddles
  const m = noise2D(x / spec.massifScale, z / spec.massifScale, spec.seed + 7);
  const massif = 1 - spec.saddleDepth * (1 - smoothstep(0.2, 0.75, m));
  // ridges, gullies, secondary summits
  const rd = ridged(x / spec.ridgeScale, z / spec.ridgeScale, spec.seed + 101);
  const shape = 0.35 + 0.65 * rd;
  // buried (MTN_BASE_Y) at the band edges, up to `height` on the tallest crests
  return MTN_BASE_Y + (spec.height - MTN_BASE_Y) * env * massif * shape;
}

/** Build one range. Pure and deterministic for a given spec. */
export function buildRange(spec: RangeSpec): RangeGeo {
  const S = spec.segments;
  const R = spec.rows;
  const dA = (Math.PI * 2) / S;
  const dR = (spec.rOuter - spec.rInner) / R;
  // shared vertex grid: (R+1) rows x S columns (column S wraps to 0)
  const vx = new Float32Array((R + 1) * S);
  const vy = new Float32Array((R + 1) * S);
  const vz = new Float32Array((R + 1) * S);
  for (let j = 0; j <= R; j++) {
    for (let i = 0; i < S; i++) {
      const k = j * S + i;
      // jitter interior vertices only; edges stay on their radius so the band
      // closes cleanly and stays buried
      const edge = j === 0 || j === R;
      const ja = edge ? 0 : (hash2D(i, j, spec.seed + 3) - 0.5) * 2 * spec.jitter;
      const jr = edge ? 0 : (hash2D(i, j, spec.seed + 5) - 0.5) * 2 * spec.jitter;
      const a = (i + ja) * dA;
      const r = spec.rInner + (j + jr) * dR;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      vx[k] = x;
      vz[k] = z;
      vy[k] = edge ? MTN_BASE_Y : rangeHeight(spec, x, z);
    }
  }

  const faceCount = S * R * 2;
  const positions = new Float32Array(faceCount * 9);
  const faceNormals = new Float32Array(faceCount * 3);
  const faceHeights = new Float32Array(faceCount * 2);
  let f = 0;
  let maxY = -Infinity;
  const emit = (a: number, b: number, c: number): void => {
    // face normal from (b-a) x (c-a); flip winding if it points down so every
    // face is front-facing from above (a heightfield never has down faces)
    const ux = vx[b] - vx[a], uy = vy[b] - vy[a], uz = vz[b] - vz[a];
    const wx = vx[c] - vx[a], wy = vy[c] - vy[a], wz = vz[c] - vz[a];
    let nx = uy * wz - uz * wy;
    let ny = uz * wx - ux * wz;
    let nz = ux * wy - uy * wx;
    if (ny < 0) {
      const t = b;
      b = c;
      c = t;
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    faceNormals.set([nx / len, ny / len, nz / len], f * 3);
    const o = f * 9;
    positions.set([vx[a], vy[a], vz[a], vx[b], vy[b], vz[b], vx[c], vy[c], vz[c]], o);
    const top = Math.max(vy[a], vy[b], vy[c]);
    faceHeights[f * 2] = (vy[a] + vy[b] + vy[c]) / 3;
    faceHeights[f * 2 + 1] = top;
    if (top > maxY) maxY = top;
    f++;
  };
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < S; i++) {
      const i1 = (i + 1) % S;
      const p00 = j * S + i;
      const p10 = j * S + i1;
      const p01 = (j + 1) * S + i;
      const p11 = (j + 1) * S + i1;
      // split each quad along the diagonal with the higher midpoint: keeps
      // ridges as crisp convex creases instead of zig-zag notches
      if (vy[p00] + vy[p11] >= vy[p10] + vy[p01]) {
        emit(p00, p10, p11);
        emit(p00, p11, p01);
      } else {
        emit(p00, p10, p01);
        emit(p10, p11, p01);
      }
    }
  }
  return { positions, faceNormals, faceHeights, faceCount, maxY };
}
