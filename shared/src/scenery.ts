// Deterministic world scenery: shared by client (rendering) and server
// (collision). Pure TS, no THREE. Everything here is a pure function of
// (points, halfWidth, seed) so client and server build byte-identical
// obstacle lists from the same track id.
import { mulberry32 } from "./trackgen.js";
import { getTrack, sampleHeights, sampleTrack, type TrackDef } from "./track.js";
import { KITS, THEMES, type LandmarkKind, type ThemeId } from "./themes.js";

// --- seeded value noise (rng reused from trackgen) -------------------------
export function hash2D(ix: number, iz: number, seed: number): number {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iz, 668265263) +
    Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function noise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm(x: number, z: number, seed: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise2D(x * freq, z * freq, seed + i * 17);
    freq *= 2.02;
    amp *= 0.5;
  }
  return value;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Smooth vertical profile along the loop: periodic sines, C-inf, closes
 *  seamlessly, amplitude ~2.7 m total. For tracks without own heights. */
export function trackProfile(n: number, seed: number): number[] {
  const rnd = mulberry32(seed + 501);
  const p1 = rnd() * Math.PI * 2;
  const p2 = rnd() * Math.PI * 2;
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = i / n;
    ys.push(
      1.7 * Math.sin(2 * Math.PI * 2 * s + p1) +
        1.0 * Math.sin(2 * Math.PI * 3 * s + p2)
    );
  }
  return ys;
}

// --- scenery output ---------------------------------------------------------
export interface SceneryTree {
  x: number;
  z: number;
  /** uniform scale */
  s: number;
}
export interface SceneryRock {
  x: number;
  z: number;
  /** uniform scale (unit boulder radius 1) */
  s: number;
  /** collision footprint radius */
  r: number;
}
export interface SceneryRail {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}
export interface ScenerySign {
  x: number;
  z: number;
  /** chevron direction: +1 bends right, -1 bends left */
  dir: 1 | -1;
}
/** Solid post (finish gantry legs). */
export interface SceneryPost {
  x: number;
  z: number;
  r: number;
}
/** Start/finish gantry spanning the road at the first centreline sample. */
export interface SceneryGantry {
  x: number;
  z: number;
  /** unit perpendicular to the track direction (left -> right across the road) */
  px: number;
  pz: number;
  /** half span between the two legs (m) */
  half: number;
}
export interface Scenery {
  /** Surface height without ramps: road profile inside the shoulder band, hills outside. */
  heightAt: (x: number, z: number) => number;
  /** The land as drawn: under a bridge it drops away below the road. */
  bedAt: (x: number, z: number) => number;
  /** What cars drive on: heightAt plus the jump ramps. */
  groundAt: (x: number, z: number) => number;
  /** Height of the jump ramp at a point, 0 elsewhere. */
  rampAt: (x: number, z: number) => number;
  ramps: SceneryRamp[];
  /** Water level (far below everything without water). */
  wet: number;
  bridges: { from: number; to: number }[];
  /** per-sample vertical profile (ribbon heights) */
  ys: number[];
  trees: SceneryTree[];
  rocks: SceneryRock[];
  rails: SceneryRail[];
  signs: ScenerySign[];
  /** collision posts (gantry legs) */
  posts: SceneryPost[];
  gantry: SceneryGantry;
  /** Decorated arches across the road (their legs are in `posts`). */
  arches: SceneryGantry[];
  /** Flat-topped rock towers. */
  buttes: SceneryRock[];
  buildings: SceneryBuilding[];
  /** Street lamps; (px, pz) points from the pole to the road. */
  lamps: { x: number; z: number; px: number; pz: number }[];
  houses: SceneryBuilding[];
  /** Grandstands; the seats face the road. */
  stands: (SceneryBuilding & { side: 1 | -1 })[];
  /** Billboards; (px, pz) runs along the board. */
  boards: { x: number; z: number; px: number; pz: number }[];
  /** Flag poles beside the start straight. */
  poles: { x: number; z: number }[];
  landmarks: { kind: LandmarkKind; x: number; z: number; r: number; yaw: number }[];
}
/** Jump ramp across the road; it rises along (dx, dz) and ends in a sharp lip. */
export interface SceneryRamp {
  /** Foot of the ramp on the centreline. */
  x: number;
  z: number;
  dx: number;
  dz: number;
  /** Distance along the road at the foot, m. */
  at: number;
  len: number;
  h: number;
}
/** Box building: size along its axis (ax, az) = w, across = d. */
export interface SceneryBuilding {
  x: number;
  z: number;
  ax: number;
  az: number;
  w: number;
  d: number;
  h: number;
}

/** Seed derivation shared by client and server for a track id. */
export function trackSeed(trackId: string): number {
  const own = getTrack(trackId).seed;
  if (own !== undefined) return own;
  return parseInt(trackId.replace(/\D/g, ""), 10) || 7;
}

/**
 * Build the deterministic scenery for a track: terrain height field plus the
 * tree / rock / guardrail / sign placement. Owns a dedicated mulberry32 RNG so
 * the lists are independent of whatever else a caller randomizes.
 */
export function buildScenery(
  points: [number, number][],
  halfWidth: number,
  seed: number,
  center?: [number, number],
  theme?: ThemeId,
  shape: Pick<TrackDef, "heights" | "ramps" | "bridges"> = {}
): Scenery {
  const T = theme && THEMES[theme];
  const rnd = mulberry32(seed);
  const n = points.length;
  let cx = center?.[0];
  let cz = center?.[1];
  if (cx === undefined || cz === undefined) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    cx = (minX + maxX) / 2;
    cz = (minZ + maxZ) / 2;
  }
  const centerPt: [number, number] = [cx, cz];

  const perPoint = shape.heights ? n / shape.heights.length : 24;
  let ys = shape.heights ? sampleHeights(shape.heights, perPoint) : trackProfile(n, seed).map((y) => y * (T?.climb ?? 1));
  // round off crests and dips, so the road never changes slope abruptly
  for (let pass = 0; pass < 3; pass++)
    ys = ys.map((_, i) => {
      let sum = 0;
      for (let k = -3; k <= 3; k++) sum += ys[(i + k + n) % n];
      return sum / 7;
    });
  // distance along the road at every sample
  const cum: number[] = [0];
  for (let i = 0; i < n; i++) cum.push(cum[i] + Math.hypot(points[(i + 1) % n][0] - points[i][0], points[(i + 1) % n][1] - points[i][1]));
  const loop = cum[n];
  const bridges = (shape.bridges ?? []).map(([a, b]) => ({ from: Math.round(a * perPoint), to: Math.round(b * perPoint) }));
  /** 0..1: how much a sample is bridge (eased at both ends). */
  const onBridge = points.map((_, i) => Math.max(0, ...bridges.map((b) => Math.min(1, Math.max(0, Math.min(i - b.from, b.to - i) / 5 + 0.2)))));
  // how far the track itself reaches toward the sea
  const shore = T?.sea ? Math.max(...points.map(([x, z]) => (x - centerPt[0]) * T.sea![0] + (z - centerPt[1]) * T.sea![1])) : 0;

  const distToTrack = (x: number, z: number): number => {
    let d = Infinity;
    for (let i = 0; i < n; i += 2) {
      const dx = x - points[i][0];
      const dz = z - points[i][1];
      const q = dx * dx + dz * dz;
      if (q < d) d = q;
    }
    return Math.sqrt(d);
  };

  const hillsAt = (x: number, z: number): number => {
    let y = (fbm(x * 0.01 + 3.1, z * 0.01 + 7.7, seed, 4) - (T?.base ?? 0.3)) * (T?.relief ?? 34);
    const r = Math.hypot(x - centerPt[0], z - centerPt[1]);
    if (r > 300) {
      const t = smoothstep(300, 560, r);
      y += t * (6 + fbm(x * 0.005, z * 0.005, seed + 99, 3) * 14);
    }
    if (T?.sea) {
      const out = (x - centerPt[0]) * T.sea[0] + (z - centerPt[1]) * T.sea[1] - shore;
      const t = smoothstep(14, 90, out);
      y = y * (1 - t) - 16 * t;
    }
    return y;
  };

  // per-sample profile cache + nearest-segment lookup keeps heightAt cheap
  const profile = (s: number): number => {
    const fi = (((s % 1) + 1) % 1) * n;
    const i = Math.floor(fi) % n;
    const t = fi - Math.floor(fi);
    return ys[i] + (ys[(i + 1) % n] - ys[i]) * t;
  };
  const nearestS = (x: number, z: number): number => {
    let best = Infinity;
    let bi = 0;
    for (let i = 0; i < n; i++) {
      const dx = x - points[i][0];
      const dz = z - points[i][1];
      const q = dx * dx + dz * dz;
      if (q < best) {
        best = q;
        bi = i;
      }
    }
    // Position along the segment before or after that sample. Looking only at
    // the one after it held the height still for half a segment and then jumped:
    // invisible steps all along the road.
    const along = (i: number): number => {
      const [ax, az] = points[i];
      const [bx, bz] = points[(i + 1) % n];
      const ex = bx - ax;
      const ez = bz - az;
      return ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1);
    };
    const after = along(bi);
    if (after >= 0) return (bi + Math.min(1, after)) / n;
    const prev = (bi - 1 + n) % n;
    return (prev + Math.max(0, Math.min(1, along(prev)))) / n;
  };

  const heightAt = (x: number, z: number): number => {
    const exact = profile(nearestS(x, z));
    const d = distToTrack(x, z);
    if (d < halfWidth + 3) return exact;
    // Away from the road, weigh all of it by distance: taking only the nearest
    // piece made cliffs halfway between two sections of different height.
    let sum = 0, wy = 0, wb = 0;
    for (let i = 0; i < n; i += 2) {
      const q = (x - points[i][0]) ** 2 + (z - points[i][1]) ** 2 + 1;
      const w = 1 / (q * q * q);
      sum += w;
      wy += w * ys[i];
      wb += w * onBridge[i];
    }
    const k = smoothstep(halfWidth + 3, halfWidth + 9, d);
    const roadY = exact + (wy / sum - exact) * k;
    const bridge = wb / sum;
    // the land climbs with the road, so a high road runs over a hill, not a dam
    let hy = hillsAt(x, z) + (wy / sum) * 0.9 * (1 - smoothstep(30, 190, d));
    let width = 20;
    if (bridge > 0.02) {
      const floor = T?.water !== undefined ? T.water - 3.5 : roadY - 20;
      const near = bridge * (1 - smoothstep(38, 85, d));
      hy += (Math.min(hy, floor) - hy) * near;
      width -= 13 * near;
    }
    const t = smoothstep(0, 1, (d - (halfWidth + 3)) / width);
    return roadY + (hy - roadY) * t;
  };

  const bedAt = (x: number, z: number): number => {
    const h = heightAt(x, z);
    if (!bridges.length) return h;
    const s = nearestS(x, z) * n;
    const b = onBridge[Math.floor(s) % n];
    if (b <= 0.2) return h;
    const floor = T?.water !== undefined ? T.water - 3.5 : profile(s / n) - 20;
    return h + (Math.min(h, floor) - h) * smoothstep(0.2, 1, b) * (1 - smoothstep(halfWidth + 10, halfWidth + 16, distToTrack(x, z)));
  };

  // bend per sample, for finding straights
  const bendAt = points.map((p, i) => {
    const a = points[(i - 1 + n) % n], c = points[(i + 1) % n];
    const t0 = Math.atan2(p[0] - a[0], p[1] - a[1]), t1 = Math.atan2(c[0] - p[0], c[1] - p[1]);
    return Math.abs(Math.atan2(Math.sin(t1 - t0), Math.cos(t1 - t0)));
  });

  // --- jump ramps: each on the straightest run-up + landing still free
  const ramps: SceneryRamp[] = [];
  for (const h of shape.ramps ?? []) {
    const len = 7 + h * 3.5;
    let best = 0.6; // rad of bend tolerated from run-up to landing
    let foot = -1;
    for (let i = 0; i < n; i++) {
      const s0 = cum[i];
      if (s0 < 70 || s0 > loop - 130) continue; // not around the start line
      if (ramps.some((o) => Math.abs(o.at - s0) < 150)) continue;
      let bend = 0, j = (i - 6 + n) % n, clear = true;
      for (let gone = -12; gone < len + 52; gone += cum[j + 1] - cum[j], j = (j + 1) % n) {
        bend += bendAt[j] * (gone < len + 8 ? 1.6 : 1);
        if (onBridge[j] > 0) clear = false;
      }
      // a landing that keeps climbing is harsh; one that falls away is a longer flight
      const rise = ys[(i + 18) % n] - ys[(i + 6) % n];
      bend += Math.max(0, rise) * 0.03;
      if (clear && bend < best) { best = bend; foot = i; }
    }
    if (foot < 0) continue;
    const [x, z] = points[foot], [nx, nz] = points[(foot + 2) % n];
    const l = Math.hypot(nx - x, nz - z) || 1;
    ramps.push({ x, z, dx: (nx - x) / l, dz: (nz - z) / l, at: cum[foot], len, h });
  }
  const rampAt = (x: number, z: number): number => {
    for (const p of ramps) {
      const rx = x - p.x, rz = z - p.z;
      const along = rx * p.dx + rz * p.dz;
      if (along <= 0 || along > p.len || Math.abs(rx * p.dz - rz * p.dx) > halfWidth + 0.4) continue;
      const t = along / p.len;
      return p.h * t * (0.35 + 0.65 * t); // steeper toward the lip
    }
    return 0;
  };
  const groundAt = (x: number, z: number): number => heightAt(x, z) + rampAt(x, z);
  const nearRamp = (x: number, z: number, m: number) => ramps.some((p) => Math.hypot(x - p.x - p.dx * p.len, z - p.z - p.dz * p.len) < m);
  const nearBridge = (x: number, z: number, m: number) => bridges.some((b) => {
    for (let i = b.from; i <= b.to; i += 3) if (Math.hypot(points[i % n][0] - x, points[i % n][1] - z) < m) return true;
    return false;
  });

  // --- trees: cluster forests (some anchored beside the track) + singles + heroes
  const trees: SceneryTree[] = [];
  const clearOfTrack = (x: number, z: number, margin: number): boolean => {
    for (let i = 0; i < n; i += 2) {
      const dx = points[i][0] - x;
      const dz = points[i][1] - z;
      const m = halfWidth + margin;
      if (dx * dx + dz * dz < m * m) return false;
    }
    return true;
  };
  const okSpot = (x: number, z: number, margin: number): boolean => {
    if (!clearOfTrack(x, z, margin)) return false;
    const r = Math.hypot(x - centerPt[0], z - centerPt[1]);
    if (r > 430) return false;
    const y = heightAt(x, z);
    return T ? y < 40 && y > (T.water ?? -30) + 0.8 : y < 26 && y > -0.1;
  };
  const anchors = [26, 52, 84, 120, 160, 200, 240];
  for (let cIdx = 0; cIdx < 18; cIdx++) {
    let ax: number;
    let az: number;
    if (cIdx < anchors.length) {
      const [px0, pz0] = points[anchors[cIdx]];
      const side = cIdx % 2 === 0 ? 1 : -1;
      const off = 22 + rnd() * 34;
      const [px1, pz1] = points[(anchors[cIdx] + 6) % n];
      const dx = px1 - px0;
      const dz = pz1 - pz0;
      const len = Math.hypot(dx, dz) || 1;
      ax = px0 + (-dz / len) * off * side;
      az = pz0 + (dx / len) * off * side;
    } else {
      const a = rnd() * Math.PI * 2;
      const rr = 70 + rnd() * 300;
      ax = centerPt[0] + Math.cos(a) * rr;
      az = centerPt[1] + Math.sin(a) * rr;
    }
    const cnt = 10 + Math.floor(rnd() * 14);
    for (let i = 0; i < cnt * 3 && trees.length < 480; i++) {
      const x = ax + (rnd() + rnd() - 1) * 26;
      const z = az + (rnd() + rnd() - 1) * 26;
      if (!okSpot(x, z, 7)) continue;
      trees.push({ x, z, s: 1.0 + rnd() * 1.6 });
    }
  }
  let guard = 0;
  while (trees.length < 480 && guard++ < 6000) {
    const a = rnd() * Math.PI * 2;
    const rr = 40 + rnd() * 360;
    const x = centerPt[0] + Math.cos(a) * rr;
    const z = centerPt[1] + Math.sin(a) * rr;
    if (!okSpot(x, z, 8)) continue;
    trees.push({ x, z, s: 0.9 + rnd() * 1.8 });
  }
  const heroAt: Array<[number, number]> = [
    [-16, 6],
    [-22, -4],
    [18, 10],
    [-14, -12],
  ];
  for (const [hx, hz] of heroAt) {
    const x = points[0][0] + hx;
    const z = points[0][1] + hz;
    if (okSpot(x, z, 6)) trees.push({ x, z, s: 2.6 + rnd() * 0.8 });
  }
  // roadside rows: pines 6-15 m off the edge on both sides, with gaps so the
  // line breathes; big scales give foreground presence. Kept >= hw+5 from the
  // centerline so the driving corridor stays clear.
  for (let i = 0; i < n - 2 && trees.length < 880; i += 5) {
    if (rnd() < 0.25) continue; // gaps
    const [x, z] = points[i];
    const [nx, nz] = points[(i + 2) % n];
    const dx = nx - x;
    const dz = nz - z;
    const len = Math.hypot(dx, dz) || 1;
    const px = -dz / len;
    const pz = dx / len;
    for (const side of [1, -1]) {
      if (rnd() < 0.15) continue;
      if (trees.length >= 880) break;
      const off = halfWidth + 6 + rnd() * 9;
      const tx = x + px * off * side + (rnd() - 0.5) * 3;
      const tz = z + pz * off * side + (rnd() - 0.5) * 3;
      if (!clearOfTrack(tx, tz, 5)) continue;
      trees.push({ x: tx, z: tz, s: 1.7 + rnd() * 1.5 });
    }
  }

  // --- rocks: faceted boulder clusters near track edges
  const rocks: SceneryRock[] = [];
  for (let cIdx = 0; cIdx < 12; cIdx++) {
    const i = Math.floor(rnd() * n);
    const [x, z] = points[i];
    const [nx, nz] = points[(i + 1) % n];
    const dx = nx - x;
    const dz = nz - z;
    const len = Math.hypot(dx, dz) || 1;
    const side = rnd() > 0.5 ? 1 : -1;
    // clusters sit a few metres off the road in the grass, never on the
    // shoulder: one big boulder plus 1-2 small companions
    const big = 2.4 + rnd() * 1.8; // reference boulders: car-height and bigger
    const off = halfWidth + 5 + big + rnd() * 5;
    const bx = x + (-dz / len) * off * side;
    const bz = z + (dx / len) * off * side;
    if (!clearOfTrack(bx, bz, 4 + big)) continue;
    rocks.push({ x: bx, z: bz, s: big, r: big * 0.95 });
    const cnt = 1 + Math.floor(rnd() * 2);
    for (let k = 0; k < cnt; k++) {
      const s = 0.7 + rnd() * 0.6;
      rocks.push({
        x: bx + (rnd() - 0.5) * 5,
        z: bz + (rnd() - 0.5) * 5,
        s,
        r: s * 0.95,
      });
    }
  }

  // --- rock outcrops: groups of big boulders further out, the reference's cliffs
  for (let k = 0; k < 9; k++) {
    const i = Math.floor(((k + rnd() * 0.7) / 9) * n);
    const [x, z] = points[i];
    const [nx, nz] = points[(i + 1) % n];
    const len = Math.hypot(nx - x, nz - z) || 1;
    const tx = (nx - x) / len;
    const tz = (nz - z) / len;
    const side = rnd() > 0.5 ? 1 : -1;
    const off = halfWidth + 20 + rnd() * 14;
    for (let j = -2; j <= 2; j++) {
      const s = 4 + rnd() * 3.5 - Math.abs(j) * 0.7;
      const rx = x - tz * side * (off + rnd() * 4) + tx * j * 5.5;
      const rz = z + tx * side * (off + rnd() * 4) + tz * j * 5.5;
      if (clearOfTrack(rx, rz, 7 + s)) rocks.push({ x: rx, z: rz, s, r: s * 0.95 });
    }
  }

  // --- guardrail runs + chevron sign anchors (outer edge of corners)
  const rails: SceneryRail[] = [];
  const signs: ScenerySign[] = [];
  const turns: number[] = [];
  const sides: Array<1 | -1> = [];
  for (let i = 0; i < n; i++) {
    const [x, z] = points[i];
    const [nx, nz] = points[(i + 1) % n];
    const dx = nx - x;
    const dz = nz - z;
    const len = Math.hypot(dx, dz) || 1;
    const [ax2, az2] = points[(i + 2) % n];
    const d2x = ax2 - nx;
    const d2z = az2 - nz;
    const len2 = Math.hypot(d2x, d2z) || 1;
    turns.push((dx * d2z - dz * d2x) / (len * len2));
    const [px0, pz0] = points[(i - 1 + n) % n];
    const bx2 = px0 + nx - 2 * x;
    const bz2 = pz0 + nz - 2 * z;
    const perpX = -dz / len;
    const perpZ = dx / len;
    sides.push((Math.sign(bx2 * perpX + bz2 * perpZ) || 1) as 1 | -1);
  }
  let lastSign = -99;
  for (let i = 0; i < n; i++) {
    const sharp = Math.abs(turns[i]) >= 0.02;
    const outer = sides[i] === 1 ? -1 : 1;
    for (const side of onBridge[i] > 0 ? [1, -1] : sharp ? [outer] : []) {
      const [x, z] = points[i];
      const [nx, nz] = points[(i + 1) % n];
      const dx = nx - x;
      const dz = nz - z;
      const len = Math.hypot(dx, dz) || 1;
      const px = (-dz / len) * side;
      const pz = (dx / len) * side;
      const ox = x + px * (halfWidth + 1.5);
      const oz = z + pz * (halfWidth + 1.5);
      const nx2 = nx + px * (halfWidth + 1.5);
      const nz2 = nz + pz * (halfWidth + 1.5);
      rails.push({ ax: ox, az: oz, bx: nx2, bz: nz2 });
    }
    if (Math.abs(turns[i]) >= 0.035 && i - lastSign >= 5) {
      lastSign = i;
      const side = sides[i] === 1 ? -1 : 1;
      const [x, z] = points[i];
      const [nx, nz] = points[(i + 1) % n];
      const dx = nx - x;
      const dz = nz - z;
      const len = Math.hypot(dx, dz) || 1;
      const px = (-dz / len) * side;
      const pz = (dx / len) * side;
      signs.push({
        x: x + px * (halfWidth + 2.8),
        z: z + pz * (halfWidth + 2.8),
        dir: turns[i] > 0 ? 1 : -1,
      });
    }
  }

  // start/finish gantry: legs just outside the shoulder at sample 0; clear
  // nearby trees/rocks/signs so nothing grows through the arch
  const [gx, gz] = points[0];
  const [gnx, gnz] = points[1];
  const gl = Math.hypot(gnx - gx, gnz - gz) || 1;
  const gpx = -(gnz - gz) / gl;
  const gpz = (gnx - gx) / gl;
  const half = halfWidth + 2.6;
  const gantry: SceneryGantry = { x: gx, z: gz, px: gpx, pz: gpz, half };
  const posts: SceneryPost[] = [-1, 1].map((sd) => ({ x: gx + gpx * half * sd, z: gz + gpz * half * sd, r: 0.35 }));

  // arches: evenly around the loop, on the straightest spot nearby
  const arches: SceneryGantry[] = [];
  for (let k = 1; k <= (T?.arches?.count ?? 0); k++) {
    let i = Math.round((k / (T!.arches!.count + 1)) * n);
    for (let j = i - 12, best = Infinity; j <= i + 12; j++) {
      let bend = 0;
      for (let q = -4; q <= 4; q++) bend += Math.abs(turns[(j + q + n) % n]) + onBridge[(j + q + n) % n];
      if (nearRamp(points[(j + n) % n][0], points[(j + n) % n][1], 30)) bend += 9;
      if (bend < best) { best = bend; i = j; }
    }
    const [x, z] = points[i % n];
    const [nx, nz] = points[(i + 1) % n];
    const len = Math.hypot(nx - x, nz - z) || 1;
    const a: SceneryGantry = { x, z, px: -(nz - z) / len, pz: (nx - x) / len, half: halfWidth + T!.arches!.off };
    arches.push(a);
    for (const sd of [-1, 1]) posts.push({ x: x + a.px * a.half * sd, z: z + a.pz * a.half * sd, r: T!.arches!.r });
  }

  // two rows of buildings along the road, the back row taller
  const buildings: SceneryBuilding[] = [];
  if (T?.buildings)
    for (const row of [0, 1])
      for (let i = 0; i < n; i += 9)
        for (const side of [1, -1]) {
          const w = 13 + rnd() * 12, d = 12 + rnd() * 9;
          const h = row ? 34 + rnd() * rnd() * 90 : 11 + rnd() * 26;
          const [x, z] = points[i];
          const [nx, nz] = points[(i + 1) % n];
          const len = Math.hypot(nx - x, nz - z) || 1;
          const ax = (nx - x) / len, az = (nz - z) / len;
          const off = (halfWidth + 13 + d / 2 + rnd() * 5 + row * (30 + rnd() * 14)) * side;
          const b = { x: x - az * off, z: z + ax * off, ax, az, w, d, h };
          const reach = Math.hypot(w, d) / 2;
          if (!clearOfTrack(b.x, b.z, reach + 7)) continue;
          if (buildings.some((o) => Math.hypot(o.x - b.x, o.z - b.z) < reach + Math.hypot(o.w, o.d) / 2 - 2)) continue;
          buildings.push(b);
        }

  const buttes: SceneryRock[] = [];
  for (let k = 0; k < (T?.buttes ?? 0); k++) {
    const a = ((k + rnd() * 0.8) / T!.buttes!) * Math.PI * 2;
    const s = 16 + rnd() * 30;
    for (let r = 60; r < 620; r += 12) {
      const x = centerPt[0] + Math.cos(a) * r, z = centerPt[1] + Math.sin(a) * r;
      // the first free place going outward, some with extra distance
      if (r < 200 + rnd() * 200 || !clearOfTrack(x, z, s + 22)) continue;
      buttes.push({ x, z, s, r: s * 1.02 });
      break;
    }
  }

  const lamps: Scenery["lamps"] = [];
  if (T?.lamps)
    for (let i = 4, side = 1; i < n; i += 8, side = -side) {
      const [x, z] = points[i];
      const [nx, nz] = points[(i + 1) % n];
      const len = Math.hypot(nx - x, nz - z) || 1;
      const px = (-(nz - z) / len) * side, pz = ((nx - x) / len) * side;
      const lx = x + px * (halfWidth + 3.4), lz = z + pz * (halfWidth + 3.4);
      if (posts.some((p) => Math.hypot(p.x - lx, p.z - lz) < 3) || signs.some((p) => Math.hypot(p.x - lx, p.z - lz) < 3)) continue;
      lamps.push({ x: lx, z: lz, px: -px, pz: -pz });
    }

  // --- man-made kit: own random numbers, so the landscape above stays put
  const kit = KITS[theme ?? "alpine"];
  const kr = mulberry32(seed + 777);
  const dirAt = (i: number): [number, number, number, number] => {
    const [x, z] = points[((i % n) + n) % n], [nx, nz] = points[(((i + 1) % n) + n) % n];
    const l = Math.hypot(nx - x, nz - z) || 1;
    return [x, z, (nx - x) / l, (nz - z) / l];
  };
  const dry = (x: number, z: number) => heightAt(x, z) > (T?.water ?? -30) + 1.2;
  type Spot = { x: number; z: number; r: number };
  const taken: Spot[] = [...buildings.map((b) => ({ x: b.x, z: b.z, r: Math.hypot(b.w, b.d) / 2 })), ...buttes];
  const free = (x: number, z: number, r: number, gap = 1) =>
    clearOfTrack(x, z, r + 5) && dry(x, z) && taken.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + r + gap) && posts.every((p) => Math.hypot(p.x - x, p.z - z) > r + p.r + 2);

  const stands: Scenery["stands"] = [];
  for (const [back, side] of [[4, 1], [4, -1], [-9, 1], [-9, -1]] as const) {
    const [x, z, ax, az] = dirAt(back - 5);
    const w = 26, d = 9;
    for (let off = halfWidth + 11; off < halfWidth + 17; off += 2) {
      const bx = x - az * off * side, bz = z + ax * off * side;
      if (!clearOfTrack(bx, bz, 8.5) || !clearOfTrack(bx + ax * 13, bz + az * 13, 5) || !clearOfTrack(bx - ax * 13, bz - az * 13, 5)) continue;
      if (!taken.every((o) => Math.hypot(o.x - bx, o.z - bz) > o.r + 14)) continue;
      stands.push({ x: bx, z: bz, ax, az, w, d, h: 7, side });
      taken.push({ x: bx, z: bz, r: 13.5 });
      break;
    }
  }
  const poles: Scenery["poles"] = [];
  for (let k = -7; k <= 9; k += 2) {
    if (k === 0 || k === 1) continue;
    const [x, z, ax, az] = dirAt(k * 2);
    for (const side of [1, -1]) {
      const px = x - az * side * (halfWidth + 3.6), pz = z + ax * side * (halfWidth + 3.6);
      if (clearOfTrack(px, pz, 2.6) && onBridge[(k * 2 + n) % n] === 0) poles.push({ x: px, z: pz });
    }
  }
  const landmarks: Scenery["landmarks"] = [];
  for (const L of kit.landmarks)
    for (let k = 0; k < L.count; k++)
      for (let tries = 0; tries < 60; tries++) {
        const [x, z, ax, az] = dirAt(Math.floor(((k + kr()) / L.count) * n));
        const side = kr() > 0.5 ? 1 : -1, off = (halfWidth + L.near + kr() * (L.far - L.near)) * side;
        const px = x - az * off, pz = z + ax * off;
        if (!free(px, pz, L.r + 2, 3) || nearBridge(px, pz, 30)) continue;
        landmarks.push({ kind: L.kind, x: px, z: pz, r: L.r, yaw: Math.atan2(x - px, z - pz) });
        taken.push({ x: px, z: pz, r: L.r + 2 });
        break;
      }
  const houses: SceneryBuilding[] = [];
  for (let v = 0; v < kit.villages; v++) {
    const start = Math.floor(((v + 0.2 + kr() * 0.6) / kit.villages) * n);
    let made = 0;
    for (let k = 0; k < 26 && made < kit.houses; k++) {
      const side = k % 2 ? 1 : -1;
      const [x, z, ax, az] = dirAt(start + Math.floor(k / 2) * 6);
      const w = 8 + kr() * 4, d = 7 + kr() * 2.5, h = 3.6 + Math.floor(kr() * 2) * 2.8;
      const off = (halfWidth + 9 + d / 2 + kr() * 7) * side;
      const px = x - az * off, pz = z + ax * off, reach = Math.hypot(w, d) / 2;
      if (!free(px, pz, reach) || nearBridge(px, pz, 24)) continue;
      const lo = heightAt(px + az * d * 0.5, pz - ax * d * 0.5), hi = heightAt(px - az * d * 0.5, pz + ax * d * 0.5);
      if (Math.abs(lo - hi) > 3.5) continue;
      houses.push({ x: px, z: pz, ax, az, w, d, h });
      taken.push({ x: px, z: pz, r: reach });
      made++;
    }
  }
  const boards: Scenery["boards"] = [];
  for (let k = 0; k < 14; k++) {
    const i = Math.floor(((k + 0.5) / 14) * n), side = k % 2 ? 1 : -1;
    const [x, z, ax, az] = dirAt(i);
    const off = (halfWidth + 10) * side;
    const px = x - az * off, pz = z + ax * off;
    if (!free(px, pz, 4.6) || nearBridge(px, pz, 26)) continue;
    // turned a little toward the cars coming at it
    const yaw = Math.atan2(-az * side, ax * side) + 0.45 * side;
    boards.push({ x: px, z: pz, px: Math.sin(yaw), pz: Math.cos(yaw) });
    taken.push({ x: px, z: pz, r: 4.6 });
  }

  const clear = (x: number, z: number, m: number) => posts.every((p) => Math.hypot(p.x - x, p.z - z) > m);
  const open = (x: number, z: number, m: number) =>
    taken.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + m) && poles.every((o) => Math.hypot(o.x - x, o.z - z) > m + 0.5);
  const rocksKept = T?.rocks === false ? [] : rocks.filter((r) => clear(r.x, r.z, 3 + r.r) && open(r.x, r.z, r.r) && !nearBridge(r.x, r.z, 16 + r.r));
  const treesKept = trees.filter(
    (t, i) =>
      (!T || hash2D(i, seed, 77) < T.trees) &&
      heightAt(t.x, t.z) > (T?.water ?? -99) + 0.6 &&
      buttes.every((b) => Math.hypot(b.x - t.x, b.z - t.z) > b.r + 2) &&
      buildings.every((b) => Math.hypot(b.x - t.x, b.z - t.z) > Math.hypot(b.w, b.d) / 2 + 2) &&
      lamps.every((l) => Math.hypot(l.x - t.x, l.z - t.z) > 3) &&
      clear(t.x, t.z, 4.5) && open(t.x, t.z, 1.5) && !nearBridge(t.x, t.z, 20) && rocksKept.every((r) => Math.hypot(r.x - t.x, r.z - t.z) > r.r + 0.8)
  );
  const signsKept = signs.filter((sg) => clear(sg.x, sg.z, 3));

  return { wet: T?.water ?? -99, heightAt, bedAt, groundAt, rampAt, ramps, bridges, houses, stands, boards, poles, landmarks, ys, trees: treesKept, rocks: rocksKept, rails, signs: signsKept, posts, gantry, arches, buttes, buildings, lamps };
}

/** Same inputs the client derives from a track id; used by both sides. */
export function sceneryForTrack(trackId: string): {
  points: [number, number][];
  halfWidth: number;
  seed: number;
  theme?: ThemeId;
  scenery: Scenery;
} {
  const def = getTrack(trackId);
  const points = sampleTrack(def, 24);
  const seed = trackSeed(def.id);
  return {
    points,
    halfWidth: def.halfWidth,
    seed,
    theme: def.theme,
    scenery: buildScenery(points, def.halfWidth, seed, undefined, def.theme, def),
  };
}