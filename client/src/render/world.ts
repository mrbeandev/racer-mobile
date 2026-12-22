// ---------------------------------------------------------------------------
// world.ts — self-contained low-poly GAME WORLD builder (everything except
// cars and UI). Rebuilt to match the reference art: warm golden-hour light,
// cream horizon sky, faceted clouds, layered faceted mountain ranges,
// sunlit faceted rolling hills, trunked tiered pines in clusters, boulders,
// grass tufts, and the full track kit (asphalt, worn line, edge lines,
// red/white apex curbs, tan gravel shoulder, wooden double guardrails,
// yellow double-chevron bend signs).
//
// API
//   buildWorld(opts: WorldOptions): THREE.Group
//     Returns ONE group containing every visual AND the light rig
//     (hemisphere + shadow-casting sun). Add it to your scene as-is:
//       scene.add(buildWorld({ points, halfWidth, seed }));
//     Lights are intentionally INSIDE the group so a single call wires the
//     whole world. Do not add a second light rig on top.
//   buildWorldLights(center?: [number, number]): THREE.Group
//     The light rig on its own (buildWorld already includes it — exported
//     only for callers that need the rig without the world).
//   createWorldFog(): THREE.Fog
//     Assign to scene.fog so distant terrain melts into the cream horizon.
//   group.userData.heightAt: (x, z) => number
//     Surface height for car contact: road profile inside halfWidth+1,
//     terrain hills outside, smooth blend across the shoulder band.
//
// Draw-call strategy: every repeated prop is an InstancedMesh (tree trunks +
// foliage = 2, rocks = 1, grass = 1, clouds = 2 variants, rail segments = 1,
// rail posts = 1). Custom BufferGeometry merges for ribbons/curbs/mountains.
// Total ~30 draw calls for the entire world. Flat shading everywhere, seeded
// mulberry32 RNG for stable placement. No imports from scene.ts.
// ---------------------------------------------------------------------------
import * as THREE from "three";
import { buildRange, MTN_BASE_Y } from "./mountainGen.js";
import { MTN_RANGES } from "./mountainRanges.js";
import type { WorldPalette, WorldTune } from "./worldTune.js";
import { SCENES, type TreeKind } from "./themes.js";
import { type Deco, buildDeco, specialTree } from "./deco.js";
import {
  buildScenery,
  clamp01,
  hash2D,
  mulberry32,
  noise2D,
  smoothstep,
  type Scenery,
  type SceneryRock,
  type SceneryTree,
  type ThemeId,
  THEMES, type TrackDef } from "@racer/shared";
import { buildKit } from "./kit.js";

export interface WorldOptions {
  /** Closed-loop track centerline, sampled [x, z] points in meters. */
  points: [number, number][];
  /** Road half width in meters. */
  halfWidth: number;
  /** Seed for all placement/noise. */
  seed: number;
  /**
   * Terrain mesh detail 0.5..1 (graphics quality). Scales the far grid and the
   * fine grid around the track; heightAt follows the same mesh, so cars stay
   * seated on what is drawn.
   */
  terrainDetail?: number;
  /** Scene (render/themes.ts); alpine meadows without one. */
  theme?: ThemeId;
  /** Heights, ramps and bridges of the track. */
  shape?: Pick<TrackDef, "heights" | "ramps" | "bridges">;
}

// --- palette sampled from the reference art (tools/palette.mjs) ----------
// Mutable live palette (see worldTune.ts). Defaults are the values the world
// has always rendered with, except the Part-B shoulder tone (muted tan).
const DEFAULT_PALETTE: WorldPalette = {
  skyTop: "#dcd8cf", // reference zenith is warm pale gray (#dbd5ca), not blue
  skyMid: "#e2d8ca",
  skyHorizon: "#f2d8b6",
  cloudLit: "#f1dec2",
  cloudShade: "#d8cabb", // soft warm-gray underside
  mtnLit: "#debf9a",
  mtnShade: "#b8a08a",
  mtnFar: "#f6d7ae",
  terrSun: "#978a46", // pre-divided: renders ~#9f8c49 (reference sunlit olive)
  terrShade: "#5e5a38", // renders ~#5f5a35
  terrFar: "#9a8769",
  terrNear: "#a6a45e", // olive grass band beside the road (reference)
  treeLit: "#5f6534", // calibrated vs user screenshot: renders ~ref #6d6e38
  treeShade: "#353d27",
  trunk: "#5a3a28",
  rockA: "#927c75", // calibrated: renders ~ref #b19277
  rockB: "#9a7e6e",
  grass: "#7d9448",
  road: "#4f5c7e",
  roadWorn: "#5d647e",
  line: "#e9dcc6",
  shoulder: "#8f8062", // muted tan gravel strip outside the curbs
  curbRed: "#c9564a",
  curbWhite: "#e8e0d2",
  rail: "#6f553e",
  railPost: "#5a4531",
};

const FOG_COLOR = 0xf2d8b6;
/** Half-size (m) of the shadowed area that follows the player. */
const SHADOW_RANGE = 95;

/** Fog matched to the horizon cream so distant terrain melts into the sky. */
export function createWorldFog(): THREE.Fog {
  return new THREE.Fog(FOG_COLOR, 375, 2423); // user-tuned 2026-12-18
}

// sun direction shared by the light rig and the cloud shading (clouds read
// it at recolour time, so setSunAngles mutates it in place)
const SUN_DIR = new THREE.Vector3(230, 88, 95).normalize();

// --- live tuning API ---------------------------------------------------------
/** A recolour callback plus the palette keys that trigger it. */
interface TuneJob {
  keys: readonly (keyof WorldPalette)[];
  apply: () => void;
  /** Terrain jobs also re-run on recolorTerrain() (nearStrength/noise). */
  terrain?: boolean;
}

/** WorldTune implementation: merges palette updates and re-runs only the
 * recolour jobs whose keys changed. No geometry rebuilds, ever. */
class WorldTuneImpl implements WorldTune {
  readonly palette: WorldPalette = { ...DEFAULT_PALETTE };
  nearStrength = 0.31; // user-tuned 2026-12-18
  terrainNoise = 0.06;
  trueMountains = false;
  readonly haze = new THREE.Color(FOG_COLOR);
  shore: { color: THREE.Color; y: number; height: number } | null = null;
  hemi!: THREE.HemisphereLight;
  sun!: THREE.DirectionalLight;
  private jobs: TuneJob[] = [];
  private sunTarget = new THREE.Vector3();
  private sunOffset = new THREE.Vector3();
  private onSun: (() => void) | null = null;

  addJob(keys: readonly (keyof WorldPalette)[], apply: () => void, terrain = false): void {
    this.jobs.push({ keys, apply, terrain });
  }

  /** Clouds (and anything else sun-shaded) refresh after a sun move. */
  setOnSunChange(fn: () => void): void {
    this.onSun = fn;
  }

  /** Point the sun orbit around the world centre (set once at build). */
  setSunTarget(x: number, y: number, z: number): void {
    this.sunTarget.set(x, y, z);
  }

  setPalette(p: Partial<WorldPalette>): void {
    const changed = new Set<string>();
    for (const k of Object.keys(p) as (keyof WorldPalette)[]) {
      if (p[k] !== undefined && p[k] !== this.palette[k]) changed.add(k);
    }
    if (changed.size === 0) return;
    Object.assign(this.palette, p);
    for (const j of this.jobs) {
      if (j.keys.some((k) => changed.has(k))) j.apply();
    }
  }

  recolorTerrain(): void {
    for (const j of this.jobs) if (j.terrain) j.apply();
  }

  /** Angles of the current sun vector: azimuth 0 = +x, 90 = +z, degrees. */
  getSunAngles(): { azimuth: number; elevation: number } {
    const dir = this.sun.position.clone().sub(this.sunTarget);
    const len = dir.length() || 1;
    return {
      azimuth: (Math.atan2(dir.z, dir.x) * 180) / Math.PI,
      elevation: (Math.asin(Math.min(1, Math.max(-1, dir.y / len))) * 180) / Math.PI,
    };
  }

  /** Sun position = target + 300 * (cos(el)cos(az), sin(el), cos(el)sin(az)). */
  setSunAngles(azimuth: number, elevation: number): void {
    const a = (azimuth * Math.PI) / 180;
    const e = (elevation * Math.PI) / 180;
    const cx = Math.cos(e) * Math.cos(a);
    const cz = Math.cos(e) * Math.sin(a);
    this.sunOffset.set(300 * cx, 300 * Math.sin(e), 300 * cz);
    this.sun.position.copy(this.sunTarget).add(this.sunOffset);
    SUN_DIR.set(cx, Math.sin(e), cz).normalize();
    this.onSun?.();
  }

  focusShadows(x: number, z: number): void {
    // move in whole shadow-map texels, or shadow edges shimmer while driving
    const cam = this.sun.shadow.camera;
    const texel = (cam.right - cam.left) / this.sun.shadow.mapSize.x;
    const right = this.shR.set(-this.sunOffset.z, 0, this.sunOffset.x).normalize();
    const up = this.shU.crossVectors(right, this.sunOffset).normalize();
    const p = this.shP.set(x, 0, z);
    const a = Math.round(p.dot(right) / texel) * texel;
    const b = Math.round(p.dot(up) / texel) * texel;
    const c = p.dot(this.shD.copy(this.sunOffset).normalize());
    this.sunTarget.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(this.shD, c);
    this.sun.target.position.copy(this.sunTarget);
    this.sun.position.copy(this.sunTarget).add(this.sunOffset);
  }
  private shR = new THREE.Vector3();
  private shU = new THREE.Vector3();
  private shP = new THREE.Vector3();
  private shD = new THREE.Vector3();
}

// --- small geometry helpers ------------------------------------------------
/** Merge non-indexed geometries (positions+normals) into one buffer geo. */
function mergeGeos(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geos = list.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.attributes.normal) ng.computeVertexNormals();
    return ng;
  });
  let total = 0;
  for (const g of geos) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  let o = 0;
  for (const g of geos) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    nor.set(g.attributes.normal.array as Float32Array, o * 3);
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  return out;
}

/** Flat ribbon along a closed polyline; returns indexed buffer geometry. */
function ribbonGeo(
  pts: [number, number][],
  inner: number,
  outer: number,
  ys: number[],
  sideOf: (i: number) => 1 | -1 | 0
): THREE.BufferGeometry {
  const n = pts.length;
  const verts: number[] = [];
  const idx: number[] = [];
  const uvs: number[] = [];
  let along = 0;
  let base = 0;
  // Central-difference tangents: every vertex of a segment pair uses the SAME
  // perpendicular, so adjacent quads share exact edge positions (watertight
  // ribbon, no seam slivers into the terrain below).
  const perpAt = (i: number): [number, number] => {
    const [px0, pz0] = pts[(i - 1 + n) % n];
    const [nx0, nz0] = pts[(i + 1) % n];
    const dx = nx0 - px0;
    const dz = nz0 - pz0;
    const len = Math.hypot(dx, dz) || 1;
    return [-dz / len, dx / len];
  };
  for (let i = 0; i < n; i++) {
    const s = sideOf(i);
    if (s === 0) continue;
    const [x, z] = pts[i];
    const [nx, nz] = pts[(i + 1) % n];
    const [px0, pz0] = perpAt(i);
    const [px1, pz1] = perpAt(i + 1);
    const px = px0 * s;
    const pz = pz0 * s;
    const qx = px1 * s;
    const qz = pz1 * s;
    const y0 = ys[i];
    const y1 = ys[(i + 1) % n];
    // metres: across, along
    const m1 = along + Math.hypot(nx - x, nz - z);
    uvs.push(inner, along, inner, m1, outer, m1, outer, along);
    along = m1;
    verts.push(
      x + px * inner, y0, z + pz * inner,
      nx + qx * inner, y1, nz + qz * inner,
      nx + qx * outer, y1, nz + qz * outer,
      x + px * outer, y0, z + pz * outer
    );
    // wind so the surface faces up: a down-facing road gets no sun and no shadows
    if (s > 0) idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  const normals: number[] = [];
  for (let i = 0; i < verts.length / 3; i++) normals.push(0, 1, 0);
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

// --- sky -------------------------------------------------------------------
function buildSky(pal: WorldPalette): THREE.Mesh {
  const geo = new THREE.SphereGeometry(1500, 32, 16);
  const pos = geo.attributes.position;
  // per-vertex parameter needed to recolour: the normalised height t
  const ts = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) ts[i] = clamp01(pos.getY(i) / 1500);
  const colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
  geo.setAttribute("color", colors);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    })
  );
  mesh.name = "sky";
  const top = new THREE.Color();
  const mid = new THREE.Color();
  const hor = new THREE.Color();
  const c = new THREE.Color();
  const recolor = (): void => {
    top.set(pal.skyTop);
    mid.set(pal.skyMid);
    hor.set(pal.skyHorizon);
    for (let i = 0; i < pos.count; i++) {
      const t = ts[i];
      if (t < 0.06) c.copy(hor).lerp(mid, smoothstep(0, 0.06, t));
      else c.copy(mid).lerp(top, smoothstep(0.06, 0.2, t));
      colors.setXYZ(i, c.r, c.g, c.b);
    }
    colors.needsUpdate = true;
  };
  recolor();
  mesh.userData.recolor = recolor;
  return mesh;
}

// --- clouds ----------------------------------------------------------------
/** Faceted flat-bottomed cloud blob merged from squashed icosahedra. */
function cloudGeo(rnd: () => number, wispy: boolean, pal: WorldPalette): THREE.BufferGeometry {
  // wide + flat: lobes ~3-4x wider than tall, few large facets
  const parts: THREE.BufferGeometry[] = [];
  const lobes = wispy ? 3 : 4;
  for (let i = 0; i < lobes; i++) {
    const g = new THREE.IcosahedronGeometry(1, 0);
    const sx = (wispy ? 1.9 : 2.4) + rnd() * 1.0;
    const sy = wispy ? 0.9 + rnd() * 0.3 : 1.5 + rnd() * 0.5;
    const sz = (wispy ? 1.2 : 1.6) + rnd() * 0.8;
    const m = new THREE.Matrix4();
    m.compose(
      new THREE.Vector3((i - lobes / 2) * 1.7 + rnd() * 0.6, 0.4 + rnd() * 0.25, (rnd() - 0.5) * 1.2),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * Math.PI, 0)),
      new THREE.Vector3(sx, sy, sz)
    );
    g.applyMatrix4(m);
    parts.push(g);
  }
  const merged = mergeGeos(parts);
  // squash the underside into a flat plane (classic low-poly cloud bottom)
  const p = merged.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < 0) p.setY(i, y * 0.15);
  }
  p.needsUpdate = true;
  merged.computeVertexNormals();
  // per-face recolour parameters: averaged face normal + random offset
  const nor = merged.attributes.normal;
  const faces = merged.attributes.position.count / 3;
  const params = new Float32Array(faces * 4);
  for (let f = 0; f < faces; f++) {
    const nx = (nor.getX(f * 3) + nor.getX(f * 3 + 1) + nor.getX(f * 3 + 2)) / 3;
    const ny = (nor.getY(f * 3) + nor.getY(f * 3 + 1) + nor.getY(f * 3 + 2)) / 3;
    const nz = (nor.getZ(f * 3) + nor.getZ(f * 3 + 1) + nor.getZ(f * 3 + 2)) / 3;
    const l = Math.hypot(nx, ny, nz) || 1;
    params[f * 4] = nx / l;
    params[f * 4 + 1] = ny / l;
    params[f * 4 + 2] = nz / l;
    params[f * 4 + 3] = (rnd() - 0.5) * 0.18;
  }
  merged.userData.cloudParams = params;
  paintCloudFaces(merged, pal);
  return merged;
}

/** Per-face constant colors: cream where the face tilts up/sunward, warm
 *  tan on shadow sides. Reads the live palette and the module SUN_DIR, so a
 *  palette or sun change simply re-runs this. Non-indexed input stays crisp. */
function paintCloudFaces(geo: THREE.BufferGeometry, pal: WorldPalette): void {
  const pos = geo.attributes.position;
  const params = geo.userData.cloudParams as Float32Array;
  let colors = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (!colors) {
    colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
    geo.setAttribute("color", colors);
  }
  const lit = new THREE.Color(pal.cloudLit);
  const shade = new THREE.Color(pal.cloudShade);
  const c = new THREE.Color();
  const n = new THREE.Vector3();
  for (let f = 0; f < params.length / 4; f++) {
    n.set(params[f * 4], params[f * 4 + 1], params[f * 4 + 2]);
    const sunward = Math.max(0, n.dot(SUN_DIR));
    const t = clamp01(0.25 + n.y * 0.6 + sunward * 0.3 + params[f * 4 + 3]);
    c.copy(shade).lerp(lit, t);
    for (let k = 0; k < 3; k++) colors.setXYZ(f * 3 + k, c.r, c.g, c.b);
  }
  colors.needsUpdate = true;
}

function buildClouds(rnd: () => number, pal: WorldPalette): THREE.Group {
  const g = new THREE.Group();
  g.name = "clouds";
  // unlit + per-face vertex colors: crisp faceted cream tops / warm shadow
  // sides exactly like the reference, independent of the sun rig
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    fog: false,
  });
  const dummy = new THREE.Object3D();
  const variants: Array<{ geo: THREE.BufferGeometry; count: number; sMin: number; sMax: number; yMin: number; yMax: number; bias: number }> = [
    { geo: cloudGeo(rnd, false, pal), count: 10, sMin: 20, sMax: 38, yMin: 170, yMax: 300, bias: 2 },
    { geo: cloudGeo(rnd, true, pal), count: 6, sMin: 8, sMax: 14, yMin: 190, yMax: 270, bias: 0 },
  ];
  for (const v of variants) {
    const inst = new THREE.InstancedMesh(v.geo, mat, v.count);
    for (let i = 0; i < v.count; i++) {
      // first `bias` clusters sit in the start-grid chase direction (+x) so
      // the reference's prominent clouds appear in typical framings; the
      // rest use stratified angles to stay separated
      const bias = i < v.bias;
      const a = bias
        ? (rnd() - 0.5) * 1.0
        : ((i + rnd() * 0.6) / v.count) * Math.PI * 2;
      const r = 500 + rnd() * 400;
      const s = v.sMin + rnd() * (v.sMax - v.sMin);
      dummy.position.set(Math.cos(a) * r, v.yMin + rnd() * (v.yMax - v.yMin), Math.sin(a) * r);
      dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
      dummy.scale.set(s * 1.25, s * (0.75 + rnd() * 0.25), s);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.name = "cloud-inst";
    g.add(inst);
  }
  g.userData.recolor = (): void => {
    for (const v of variants) paintCloudFaces(v.geo, pal);
  };
  return g;
}

/**
 * Mountain ranges: three closed ring heightfields (mountainGen.ts, tuned in
 * mountainRanges.ts), one merged mesh each (3 draw calls). Watertight by
 * construction (no holes, no culled faces, no interpenetrating peaks); verify
 * with `cd server && npx tsx ../tools/mtn-check.ts`.
 */
function buildMountainRange(
  center: [number, number],
  seed: number,
  pal: WorldPalette,
  tune: WorldTuneImpl
): THREE.Group {
  const g = new THREE.Group();
  g.name = "mountains";
  const meshes: THREE.Mesh[] = [];
  for (const L of MTN_RANGES) {
    const r = buildRange({ ...L, seed: seed + L.seedOffset });
    const pos = r.positions;
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] += center[0];
      pos[i + 2] += center[1];
    }
    const normals = new Float32Array(pos.length);
    const params = new Float32Array(r.faceCount * 7);
    for (let f = 0; f < r.faceCount; f++) {
      const nx = r.faceNormals[f * 3], ny = r.faceNormals[f * 3 + 1], nz = r.faceNormals[f * 3 + 2];
      for (let v = 0; v < 3; v++) normals.set([nx, ny, nz], f * 9 + v * 3);
      const cy = r.faceHeights[f * 2];
      const top = r.faceHeights[f * 2 + 1];
      // bottom of the range fades further into the haze (dissolving base)
      const fade = 0.3 * (1 - clamp01((cy - MTN_BASE_Y) / ((L.height - MTN_BASE_Y) * 0.35)));
      const cap = L.capAbove > 0 && top > L.height * L.capAbove ? 1 : 0;
      const noise = hash2D(f, L.seedOffset, seed) - 0.5; // +-4% facet brightness
      params.set([nx, ny, nz, noise, L.haze, fade, cap], f * 7);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: true })
    );
    mesh.name = L.name;
    mesh.userData.recolor = (): void => paintMountainFaces(geo, params, pal, tune);
    mesh.userData.recolor();
    g.add(mesh);
    meshes.push(mesh);
  }
  g.userData.recolor = (): void => {
    for (const m of meshes) m.userData.recolor();
  };
  return g;
}

/** Mountain albedo per FACE: all 3 vertices of a triangle share one colour,
 *  so flat shading stays crisp. sunward is recomputed from the stored face
 *  normals against the CURRENT SUN_DIR, so tuner sun moves re-shade the
 *  ranges correctly. Albedos keep the old ring painter's pre-compensation:
 *  the sun is strong and orange, so tones sit ~0.6x of target and are
 *  pre-cooled toward gray-mauve so rendered colours land near the reference
 *  (warm peach sunward facets, dusty mauve shade facets). */
function paintMountainFaces(
  geo: THREE.BufferGeometry,
  params: Float32Array,
  pal: WorldPalette,
  tune: WorldTuneImpl
): void {
  const lit = new THREE.Color(pal.mtnLit)
    .lerp(new THREE.Color(0xc6c2bd), 0.5)
    // per-channel counter to the strong orange sun (#ff9f30 x9.7): sunlit
    // facets were clipping to #ffedad; calibrated toward reference #e2c3a3
    .multiply(new THREE.Color(0.32, 0.33, 0.5));
  const shade = new THREE.Color(pal.mtnShade)
    .lerp(new THREE.Color(0xa6a29d), 0.5)
    // shade facets are lit mostly by the bluish hemisphere: keep them mauve (#a88c7c)
    .multiply(new THREE.Color(0.4, 0.42, 0.6));
  const far = new THREE.Color(pal.mtnFar)
    .lerp(new THREE.Color(FOG_COLOR), 0.45)
    // haze target is still sun-lit: same per-channel counter as the facets,
    // or hazed sunward faces clip to white (scene fog adds the real distance fade)
    .multiply(new THREE.Color(0.42, 0.38, 0.52));
  // pale cool cream for the subtle summit cap (not pure white), pre-countered too
  const cap = new THREE.Color(0.5, 0.46, 0.6);
  if (tune.trueMountains) {
    lit.set(pal.mtnLit);
    shade.set(pal.mtnShade);
    far.set(pal.mtnFar);
    cap.set(pal.cloudLit).multiplyScalar(0.8);
  }
  const colors = geo.attributes.color as THREE.BufferAttribute;
  const c = new THREE.Color();
  const n = new THREE.Vector3();
  for (let f = 0; f < params.length / 7; f++) {
    const o = f * 7;
    n.set(params[o], params[o + 1], params[o + 2]);
    const sunward = Math.max(0, n.dot(SUN_DIR));
    c.copy(shade).lerp(lit, smoothstep(0.05, 0.6, sunward));
    c.multiplyScalar(1 + params[o + 3] * 0.08); // +-4% facet brightness noise
    c.lerp(far, clamp01(params[o + 4] + params[o + 5])); // layer + base haze
    if (params[o + 6] > 0) c.lerp(cap, 0.55);
    for (let v = 0; v < 3; v++) colors.setXYZ(f * 3 + v, c.r, c.g, c.b);
  }
  colors.needsUpdate = true;
}

// --- terrain ----------------------------------------------------------------
// Two meshes: the far 2000 m plane for distance, plus a fine inner mesh over
// the track bbox + margin (cells INNER_SUBDIV x finer) whose edges snap to
// far-grid lines so the borders coincide. Far-mesh vertices strictly inside
// the inner rectangle sink FAR_HIDE_DROP m under it; a SKIRT_DROP m strip on
// the inner border hides any crack between the two meshes.
interface TerrainMeshInfo {
  mesh: THREE.Mesh;
  /** Per-vertex recolour parameters (stride 6, see paintTerrainVertex). */
  params: Float32Array;
  colors: THREE.BufferAttribute;
  count: number;
}

interface Terrain {
  far: THREE.Mesh;
  inner: THREE.Mesh;
  /** Mesh-aware surface sampler, exposed as group.userData.heightAt. */
  heightAt: (x: number, z: number) => number;
  recolor: () => void;
}

const TERRAIN_SIZE = 2000;
const TERRAIN_SEGS = 240;
const INNER_MARGIN = 140; // metres of fine terrain around the track bbox
const INNER_SUBDIV = 4; // inner cell = far cell / INNER_SUBDIV (~2.08 m)
const FAR_HIDE_DROP = 6; // far vertices inside the inner rect sink by this
const SKIRT_DROP = 3; // vertical strip along the inner border edges

/** Terrain colour for one vertex from its stored parameters. Params:
 *  facing, noise, radius-from-centre, dist-to-track, height, jitter. */
function paintTerrainVertex(
  c: THREE.Color,
  sc: { sun: THREE.Color; shade: THREE.Color; far: THREE.Color; near: THREE.Color },
  p: Float32Array,
  o: number,
  pal: WorldPalette,
  fogC: THREE.Color,
  halfWidth: number,
  nearStrength: number,
  terrainNoise: number,
  shore: WorldTuneImpl["shore"]
): void {
  c.copy(sc.shade.set(pal.terrShade)).lerp(sc.sun.set(pal.terrSun), clamp01(p[o] + p[o + 1] * 0.3));
  if (p[o + 4] < -0.5) c.lerp(sc.shade, 0.45);
  c.lerp(sc.far.set(pal.terrFar), smoothstep(280, 500, p[o + 2]) * 0.8);
  c.lerp(fogC, smoothstep(420, 660, p[o + 2]) * 0.95);
  c.lerp(sc.near.set(pal.terrNear), nearStrength * (1 - smoothstep(halfWidth + 2, halfWidth + 9, p[o + 3])));
  if (shore) c.lerp(shore.color, 1 - smoothstep(shore.y + shore.height * 0.5, shore.y + shore.height, p[o + 4]));
  c.offsetHSL(0, 0, (p[o + 5] - 0.5) * terrainNoise);
}

function buildTerrain(
  scenery: Scenery,
  pts: [number, number][],
  halfWidth: number,
  seed: number,
  center: [number, number],
  tune: WorldTuneImpl,
  detail = 1
): Terrain {
  const n = pts.length;
  const distToTrack = (x: number, z: number): number => {
    let d = Infinity;
    for (let i = 0; i < n; i += 2) {
      const dx = x - pts[i][0];
      const dz = z - pts[i][1];
      const q = dx * dx + dz * dz;
      if (q < d) d = q;
    }
    return Math.sqrt(d);
  };
  // mesh vertex heights: kept below the asphalt/shoulder ribbons so terrain
  // never pokes through the road kit; d may be passed precomputed
  const meshY = (x: number, z: number, d?: number): number => {
    const h = scenery.bedAt(x, z);
    const dd = d ?? distToTrack(x, z);
    if (dd < halfWidth + 1) return h - 0.35;
    if (dd < halfWidth + 3.5) return h - 0.08;
    return h;
  };

  const pal = tune.palette;
  const fogC = tune.haze;
  const sc = {
    sun: new THREE.Color(),
    shade: new THREE.Color(),
    far: new THREE.Color(),
    near: new THREE.Color(),
  };
  const c = new THREE.Color();
  const lx = 0.72;
  const lz = 0.42;

  // --- grid setup -----------------------------------------------------------
  const size = TERRAIN_SIZE;
  // even segment count keeps the grid centred on the world centre
  const segs = Math.max(80, Math.round((TERRAIN_SEGS * detail) / 2) * 2);
  const cell = size / segs;
  const ox = center[0] - size / 2;
  const oz = center[1] - size / 2;
  // track bbox -> inner rectangle, edges snapped to far-grid lines so the
  // inner border coincides with far mesh vertices (shared heights, no cracks)
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const i0 = Math.min(segs, Math.max(0, Math.ceil((minX - INNER_MARGIN - ox) / cell)));
  const i1 = Math.min(segs, Math.max(i0 + 1, Math.floor((maxX + INNER_MARGIN - ox) / cell)));
  const j0 = Math.min(segs, Math.max(0, Math.ceil((minZ - INNER_MARGIN - oz) / cell)));
  const j1 = Math.min(segs, Math.max(j0 + 1, Math.floor((maxZ + INNER_MARGIN - oz) / cell)));
  // fine cells near the track: ~2.1 m at full detail, ~2.9 m medium, ~4.2 m low
  const subdiv = Math.max(1, Math.round(cell / ((TERRAIN_SIZE / TERRAIN_SEGS / INNER_SUBDIV) / detail)));
  const ci = cell / subdiv;
  const nIX = (i1 - i0) * subdiv;
  const nIZ = (j1 - j0) * subdiv;
  const innerMinX = ox + i0 * cell;
  const innerMinZ = oz + j0 * cell;
  const innerMaxX = ox + i1 * cell;
  const innerMaxZ = oz + j1 * cell;

  // --- far mesh ---------------------------------------------------------------
  const fgeo = new THREE.PlaneGeometry(size, size, segs, segs);
  fgeo.rotateX(-Math.PI / 2);
  fgeo.translate(center[0], 0, center[1]);
  const fpos = fgeo.attributes.position;
  const fCount = fpos.count;
  const fRow = segs + 1;
  const farY = new Float32Array(fCount); // true heights (pre-sink)
  const farParams = new Float32Array(fCount * 6);
  for (let v = 0; v < fCount; v++) {
    const x = fpos.getX(v);
    const z = fpos.getZ(v);
    const gi = Math.round((x - ox) / cell);
    const gj = Math.round((z - oz) / cell);
    // distToTrack computed ONCE per vertex and reused for height + colouring
    const d = distToTrack(x, z);
    const y = meshY(x, z, d);
    farY[v] = y;
    // vertices strictly inside the inner rectangle sink under the fine mesh;
    // border vertices keep their true height so the meshes meet exactly
    const inside = gi > i0 && gi < i1 && gj > j0 && gj < j1;
    fpos.setY(v, inside ? y - FAR_HIDE_DROP : y);
    // facing from central differences on the true-height grid (clamped edges)
    const gl = farY[gj * fRow + Math.max(0, gi - 1)];
    const gr = farY[gj * fRow + Math.min(segs, gi + 1)];
    const gu = farY[Math.max(0, gj - 1) * fRow + gi];
    const gd = farY[Math.min(segs, gj + 1) * fRow + gi];
    const gy = (gr - gl) / (cell * (gi > 0 && gi < segs ? 2 : 1));
    const gz = (gd - gu) / (cell * (gj > 0 && gj < segs ? 2 : 1));
    const o = v * 6;
    farParams[o] = clamp01(0.5 + (-gy * lx - gz * lz) * 2.2);
    farParams[o + 1] = noise2D(x * 0.07, z * 0.07, seed + 7);
    farParams[o + 2] = Math.hypot(x - center[0], z - center[1]);
    farParams[o + 3] = d;
    farParams[o + 4] = y;
    farParams[o + 5] = hash2D(v, seed, 5);
  }
  const fColors = new THREE.BufferAttribute(new Float32Array(fCount * 3), 3);
  fgeo.setAttribute("color", fColors);
  const farMesh = new THREE.Mesh(
    fgeo,
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
  );
  farMesh.receiveShadow = true;
  farMesh.name = "terrain-far";
  const farInfo: TerrainMeshInfo = { mesh: farMesh, params: farParams, colors: fColors, count: fCount };

  // --- inner fine mesh --------------------------------------------------------
  // Manual grid so triangulation, heights and border snapping are exact.
  // Triangle convention matches the old PlaneGeometry sampler: per cell,
  // (v00, v01, v10) then (v01, v11, v10).
  const nVX = nIX + 1;
  const nVZ = nIZ + 1;
  const vCount = nVX * nVZ;
  const iPos = new Float32Array(vCount * 3);
  const iY = new Float32Array(vCount);
  const iParams = new Float32Array(vCount * 6);
  for (let j = 0; j < nVZ; j++) {
    for (let i = 0; i < nVX; i++) {
      const x = innerMinX + i * ci;
      const z = innerMinZ + j * ci;
      const v = j * nVX + i;
      // distToTrack computed ONCE per vertex and reused for height + colouring
      const d = distToTrack(x, z);
      const y = meshY(x, z, d);
      iY[v] = y;
      iPos[v * 3] = x;
      iPos[v * 3 + 1] = y;
      iPos[v * 3 + 2] = z;
      const o = v * 6;
      iParams[o + 1] = noise2D(x * 0.07, z * 0.07, seed + 7);
      iParams[o + 2] = Math.hypot(x - center[0], z - center[1]);
      iParams[o + 3] = d;
      iParams[o + 4] = y;
      iParams[o + 5] = hash2D(v, seed, 5);
    }
  }
  // facing from central differences on the inner grid (clamped edges)
  for (let j = 0; j < nVZ; j++) {
    for (let i = 0; i < nVX; i++) {
      const v = j * nVX + i;
      const gl = iY[j * nVX + Math.max(0, i - 1)];
      const gr = iY[j * nVX + Math.min(nIX, i + 1)];
      const gu = iY[Math.max(0, j - 1) * nVX + i];
      const gd = iY[Math.min(nIZ, j + 1) * nVX + i];
      const gy = (gr - gl) / (ci * (i > 0 && i < nIX ? 2 : 1));
      const gz = (gd - gu) / (ci * (j > 0 && j < nIZ ? 2 : 1));
      iParams[v * 6] = clamp01(0.5 + (-gy * lx - gz * lz) * 2.2);
    }
  }
  const gridIdx: number[] = [];
  for (let j = 0; j < nIZ; j++) {
    for (let i = 0; i < nIX; i++) {
      const a = j * nVX + i;
      const b = a + 1;
      const cc = a + nVX;
      const dd = cc + 1;
      gridIdx.push(a, cc, b, cc, dd, b);
    }
  }
  // 3 m skirt hanging down the four border edges (crack insurance against the
  // far mesh); skirt vertices copy their segment's top-vertex parameters so
  // recolouring matches the surface edge exactly
  const skirtPos: number[] = [];
  const skirtParams: number[] = [];
  const skirtIdx: number[] = [];
  let sv = vCount;
  const pushSkirt = (pIdx: number, qIdx: number): void => {
    const base = sv;
    const quad: Array<[number, number]> = [
      [pIdx, 0],
      [qIdx, 0],
      [qIdx, -SKIRT_DROP],
      [pIdx, -SKIRT_DROP],
    ];
    for (const [src, dy] of quad) {
      skirtPos.push(iPos[src * 3], iY[src] + dy, iPos[src * 3 + 2]);
      for (let k = 0; k < 6; k++) skirtParams.push(iParams[src * 6 + k]);
    }
    skirtIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    sv += 4;
  };
  for (let i = 0; i < nIX; i++) pushSkirt(i, i + 1); // -z border
  for (let j = 0; j < nIZ; j++) pushSkirt(j * nVX + nIX, (j + 1) * nVX + nIX); // +x
  for (let i = nIX; i > 0; i--) pushSkirt(nIZ * nVX + i, nIZ * nVX + i - 1); // +z
  for (let j = nIZ; j > 0; j--) pushSkirt(j * nVX, (j - 1) * nVX); // -x
  const iTotal = sv;
  const iPositions = new Float32Array(iTotal * 3);
  iPositions.set(iPos.subarray(0, vCount * 3));
  iPositions.set(skirtPos, vCount * 3);
  const iParamsAll = new Float32Array(iTotal * 6);
  iParamsAll.set(iParams);
  iParamsAll.set(skirtParams, vCount * 6);
  const iColors = new THREE.BufferAttribute(new Float32Array(iTotal * 3), 3);
  const igeo = new THREE.BufferGeometry();
  igeo.setAttribute("position", new THREE.BufferAttribute(iPositions, 3));
  igeo.setAttribute("color", iColors);
  igeo.setIndex(gridIdx.concat(skirtIdx));
  igeo.computeVertexNormals();
  planarUv(igeo);
  const innerMesh = new THREE.Mesh(
    igeo,
    new THREE.MeshLambertMaterial({
      map: groundTexture(),
      vertexColors: true,
      flatShading: true,
      side: THREE.DoubleSide,
    })
  );
  innerMesh.receiveShadow = true;
  innerMesh.name = "terrain-inner";
  const innerInfo: TerrainMeshInfo = { mesh: innerMesh, params: iParamsAll, colors: iColors, count: iTotal };

  // one-off dev assertion: no inner-mesh vertex within halfWidth+3 of the
  // centerline may sit at or above the road height there (runs once at build)
  {
    let violations = 0;
    for (let v = 0; v < vCount; v++) {
      if (
        iParams[v * 6 + 3] < halfWidth + 3 &&
        iY[v] >= scenery.heightAt(iPos[v * 3], iPos[v * 3 + 2])
      )
        violations++;
    }
    if (violations > 0)
      console.warn(`terrain: ${violations} inner vertices at/above road height`);
  }

  // --- live recolour ----------------------------------------------------------
  const paintInfo = (info: TerrainMeshInfo): void => {
    for (let v = 0; v < info.count; v++) {
      paintTerrainVertex(
        c,
        sc,
        info.params,
        v * 6,
        pal,
        fogC,
        halfWidth,
        tune.nearStrength,
        tune.terrainNoise,
        tune.shore
      );
      info.colors.setXYZ(v, c.r, c.g, c.b);
    }
    info.colors.needsUpdate = true;
  };
  const recolor = (): void => {
    paintInfo(farInfo);
    paintInfo(innerInfo);
  };
  recolor();
  tune.addJob(["terrSun", "terrShade", "terrFar", "terrNear"], recolor, true);

  // Car-contact sampler matching the VISIBLE meshes: road surface inside the
  // asphalt, triangle-interpolated fine terrain inside the inner rectangle,
  // far terrain outside it.
  const sampleGrid = (
    hs: Float32Array,
    row: number,
    cols: number,
    originX: number,
    originZ: number,
    step: number,
    x: number,
    z: number
  ): number => {
    const gx = (x - originX) / step;
    const gz = (z - originZ) / step;
    const i = Math.max(0, Math.min(cols - 2, Math.floor(gx)));
    const j = Math.max(0, Math.min(row - 2, Math.floor(gz)));
    const fx = Math.min(1, gx - i);
    const fz = Math.min(1, gz - j);
    const h00 = hs[j * row + i];
    const h01 = hs[(j + 1) * row + i];
    const h10 = hs[j * row + i + 1];
    const h11 = hs[(j + 1) * row + i + 1];
    if (fx + fz <= 1) return h00 * (1 - fx - fz) + h01 * fz + h10 * fx;
    return h01 * (1 - fx) + h11 * (fx - 1 + fz) + h10 * (1 - fz);
  };
  const heightAt = (x: number, z: number): number => {
    if (distToTrack(x, z) < halfWidth + 1.6) return scenery.groundAt(x, z);
    if (x >= innerMinX && x <= innerMaxX && z >= innerMinZ && z <= innerMaxZ) {
      return sampleGrid(iY, nVX, nVX, innerMinX, innerMinZ, ci, x, z);
    }
    return sampleGrid(farY, fRow, fRow, ox, oz, cell, x, z);
  };

  return { far: farMesh, inner: innerMesh, heightAt, recolor };
}

// --- trees ------------------------------------------------------------------
/** Height (in tree-scale units) of the lowest foliage tier's bottom edge. */
export const TREE_CANOPY_BASE = 1.6;
/** Radius (tree-scale units) of the lowest, widest foliage tier. */
export const TREE_CANOPY_RADIUS = 1.45;
function hashKey(x: number, y: number, z: number, salt: number): number {
  const k =
    Math.imul(Math.round(x * 64), 73856093) ^
    Math.imul(Math.round(y * 64), 19349663) ^
    Math.imul(Math.round(z * 64), 83492791) ^
    Math.imul(salt + 1, 2654435761);
  const n = Math.imul(k ^ (k >>> 13), 1274126177) >>> 0;
  return (n ^ (n >>> 16)) >>> 0;
}
function treeGeos(kind: TreeKind): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry; snow?: THREE.BufferGeometry } {
  if (kind !== "pine" && kind !== "snowpine") return specialTree(kind);
  const caps: THREE.BufferGeometry[] = [];
  // Reference pines: tall visible trunk, lowest tier well above car roofs.
  // Lowest tier bottom at y = TREE_CANOPY_BASE (x scale) so a car can't sit in the foliage.
  const trunk = new THREE.CylinderGeometry(0.13, 0.2, 2.2, 5);
  trunk.translate(0, 1.1, 0);
  // 4 stacked cone tiers, baked offsets so one instance matrix places them all
  const tiers: THREE.BufferGeometry[] = [];
  // Imperfect hand-made tiers (reference): 6-sided cones, rim vertices
  // jittered in radius/height, tips nudged off-axis, each tier slightly
  // rotated/tilted. Jitter keyed on quantized position so shared corners of
  // the non-indexed cone stay welded (no cracks).
  let tierNo = 0;
  const tier = (r: number, h: number, y: number) => {
    const g = new THREE.ConeGeometry(r, h, 8, 1, false).toNonIndexed();
    const p = g.attributes.position;
    const k = tierNo++;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), yy = p.getY(i), z = p.getZ(i);
      const u = hashKey(x, yy, z, k) / 4294967296;
      const v = hashKey(z, x, yy, k + 7) / 4294967296;
      if (yy < 0) {
        // rim: ragged radius, drooping/lifting edge
        const rj = 0.82 + u * 0.36;
        p.setXYZ(i, x * rj, yy + (v - 0.5) * 0.35 * h, z * rj);
      } else {
        // tip: off-centre
        p.setXYZ(i, x + (u - 0.5) * 0.25 * r, yy, z + (v - 0.5) * 0.25 * r);
      }
    }
    const place = (q: THREE.BufferGeometry) => {
      q.computeVertexNormals();
      q.rotateY(k * 0.7);
      q.rotateZ((((k * 37) % 5) - 2) * 0.025);
      q.translate(0, y, 0);
      return q;
    };
    if (kind === "snowpine") {
      // snow: the upper part of the same tier, a touch bigger
      const s = g.clone();
      const q = s.attributes.position;
      for (let i = 0; i < q.count; i++) {
        if (q.getY(i) < 0) q.setXYZ(i, q.getX(i) * 0.7, h / 2 + (q.getY(i) - h / 2) * 0.62 + 0.07, q.getZ(i) * 0.7);
        else q.setY(i, q.getY(i) + 0.06);
      }
      caps.push(place(s));
    }
    tiers.push(place(g));
  };
  const lift = TREE_CANOPY_BASE - (2.15 - 2.1 / 2);
  tier(1.45, 1.9, 2.05 + lift);
  tier(1.24, 1.75, 2.95 + lift);
  tier(1.0, 1.6, 3.8 + lift);
  tier(0.76, 1.45, 4.65 + lift);
  tier(0.5, 1.4, 5.55 + lift);
  return { trunk, foliage: mergeGeos(tiers), snow: caps.length ? mergeGeos(caps) : undefined };
}

function buildTreeInstances(
  trees: SceneryTree[],
  heightAt: (x: number, z: number) => number,
  rnd: () => number,
  pal: WorldPalette,
  tune: WorldTuneImpl,
  kind: TreeKind
): THREE.Group {
  const g = new THREE.Group();
  g.name = "trees";
  const { trunk, foliage, snow } = treeGeos(kind);
  const trunkMat = new THREE.MeshLambertMaterial({ color: pal.trunk, flatShading: true });
  // white base: per-instance color carries the lit/shade green tint
  const leafMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    flatShading: true,
    side: kind === "palm" ? THREE.DoubleSide : THREE.FrontSide,
  });

  const dummy = new THREE.Object3D();
  const trunkInst = new THREE.InstancedMesh(trunk, trunkMat, trees.length);
  const leafInst = new THREE.InstancedMesh(foliage, leafMat, trees.length);
  const col = new THREE.Color();
  // per-instance recolour parameters, stored so setPalette never rebuilds
  const leafMix = new Float32Array(trees.length);
  const leafOff = new Float32Array(trees.length * 3);
  trees.forEach((sp, i) => {
    const y = heightAt(sp.x, sp.z);
    dummy.position.set(sp.x, y - 0.12, sp.z);
    dummy.rotation.set((rnd() - 0.5) * 0.07, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.07);
    dummy.scale.set(sp.s * (0.9 + rnd() * 0.2), sp.s * (0.88 + rnd() * 0.3), sp.s * (0.9 + rnd() * 0.2));
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    leafInst.setMatrixAt(i, dummy.matrix);
    leafMix[i] = 0.35 + rnd() * 0.65;
    leafOff[i * 3] = (rnd() - 0.5) * 0.02;
    leafOff[i * 3 + 1] = (rnd() - 0.5) * 0.06;
    leafOff[i * 3 + 2] = (rnd() - 0.5) * 0.05;
    leafInst.setColorAt(i, paintTreeCol(col, pal, leafMix[i], leafOff, i));
  });
  trunkInst.instanceMatrix.needsUpdate = true;
  leafInst.instanceMatrix.needsUpdate = true;
  if (leafInst.instanceColor) leafInst.instanceColor.needsUpdate = true;
  trunkInst.name = "tree-trunks";
  leafInst.name = "tree-foliage";
  trunkInst.castShadow = true;
  leafInst.castShadow = true;
  trunkInst.receiveShadow = true;
  leafInst.receiveShadow = true;
  g.add(trunkInst, leafInst);
  if (snow) {
    const inst = new THREE.InstancedMesh(snow, new THREE.MeshLambertMaterial({ color: 0xf1f4fb, flatShading: true }), trees.length);
    inst.instanceMatrix = leafInst.instanceMatrix;
    inst.name = "tree-snow";
    g.add(inst);
  }
  const recolor = (): void => {
    for (let i = 0; i < trees.length; i++) {
      leafInst.setColorAt(i, paintTreeCol(col, pal, leafMix[i], leafOff, i));
    }
    if (leafInst.instanceColor) leafInst.instanceColor.needsUpdate = true;
  };
  tune.addJob(["treeLit", "treeShade"], recolor);
  tune.addJob(["trunk"], () => trunkMat.color.set(pal.trunk));
  return g;
}

/** Tree foliage colour for one instance from its stored mix + HSL offsets. */
function paintTreeCol(
  col: THREE.Color,
  pal: WorldPalette,
  mix: number,
  off: Float32Array,
  i: number
): THREE.Color {
  col
    .copy(new THREE.Color(pal.treeShade))
    .lerp(new THREE.Color(pal.treeLit), mix);
  col.offsetHSL(off[i * 3], off[i * 3 + 1], off[i * 3 + 2]);
  return col;
}

// --- rocks + grass -----------------------------------------------------------
function buildRockInstances(
  rocks: SceneryRock[],
  heightAt: (x: number, z: number) => number,
  rnd: () => number,
  pal: WorldPalette,
  tune: WorldTuneImpl
): THREE.InstancedMesh {
  // rounded low-poly boulder. IcosahedronGeometry is non-indexed (each face
  // carries its own copy of every corner), so per-vertex jitter by index
  // cracks the shell. Key the jitter on quantized position instead: coincident
  // corners hash identically and move together.
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const posKey = (x: number, y: number, z: number): number => {
    const k =
      Math.imul(Math.round(x * 64), 73856093) ^
      Math.imul(Math.round(y * 64), 19349663) ^
      Math.imul(Math.round(z * 64), 83492791);
    const n = Math.imul(k ^ (k >>> 13), 1274126177) >>> 0;
    return (n ^ (n >>> 16)) >>> 0;
  };
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const j = 0.8 + (posKey(x, y, z) / 4294967296) * 0.3;
    p.setXYZ(i, x * j * 1.1, Math.min(y, 0.72) * j, z * j); // flattened top
  }
  g.computeVertexNormals();
  // white base: per-instance color carries the tan/gray tint
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const inst = new THREE.InstancedMesh(g, mat, rocks.length);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  // per-instance mix factor between rockA (gray) and rockB (beige); both
  // pre-cooled low-saturation so the golden sun lands them on the reference
  // pale warm gray-beige. Stored so setPalette never rebuilds.
  const rockMix = new Float32Array(rocks.length);
  rocks.forEach((rock, i) => {
    const x = rock.x;
    const z = rock.z;
    const s = rock.s;
    dummy.position.set(x, heightAt(x, z) + s * 0.25, z);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.set(s * (0.9 + rnd() * 0.2), s * (0.75 + rnd() * 0.25), s * (0.9 + rnd() * 0.2));
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    rockMix[i] = rnd();
    inst.setColorAt(i, paintRockCol(col, pal, rockMix[i]));
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.castShadow = true;
  inst.receiveShadow = true;
  inst.name = "rocks";
  tune.addJob(["rockA", "rockB"], () => {
    for (let i = 0; i < rocks.length; i++) {
      inst.setColorAt(i, paintRockCol(col, pal, rockMix[i]));
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  });
  return inst;
}

/** Rock tint for one instance from its stored gray<->beige mix. */
function paintRockCol(col: THREE.Color, pal: WorldPalette, mix: number): THREE.Color {
  return col.copy(new THREE.Color(pal.rockA)).lerp(new THREE.Color(pal.rockB), mix);
}

function buildGrass(
  rnd: () => number,
  pts: [number, number][],
  halfWidth: number,
  heightAt: (x: number, z: number) => number,
  pal: WorldPalette,
  tune: WorldTuneImpl
): THREE.Mesh {
  // spiky tuft: a few thin tilted spikes merged into one geometry
  const spikes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const g = new THREE.ConeGeometry(0.055, 0.62 + (i % 3) * 0.16, 4);
    g.translate(0, 0.3, 0);
    const m = new THREE.Matrix4();
    const tilt = 0.28 + (i % 3) * 0.14;
    m.makeRotationZ(tilt * (i % 2 === 0 ? 1 : -1));
    const yaw = new THREE.Matrix4().makeRotationY((i / 5) * Math.PI * 2);
    m.premultiply(yaw);
    m.setPosition((i % 3) * 0.09 - 0.09, 0, (i % 2) * 0.1 - 0.05);
    g.applyMatrix4(m);
    spikes.push(g);
  }
  const tuft = mergeGeos(spikes);
  // white base: per-instance color carries the olive tint
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const spots: Array<[number, number]> = [];
  for (let i = 0; i < 900; i++) {
    const si = Math.floor(rnd() * pts.length);
    const [x, z] = pts[si];
    const [nx, nz] = pts[(si + 1) % pts.length];
    const dx = nx - x;
    const dz = nz - z;
    const len = Math.hypot(dx, dz) || 1;
    const side = rnd() > 0.5 ? 1 : -1;
    // start well outside the curbs/shoulder so tufts never sprout on the kit
    const off = halfWidth + 2.2 + rnd() * 5;
    spots.push([
      x + (-dz / len) * off * side + (rnd() - 0.5) * 2,
      z + (dx / len) * off * side + (rnd() - 0.5) * 2,
    ]);
  }
  const inst = new THREE.InstancedMesh(tuft, mat, spots.length);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  // per-instance HSL offsets, stored so setPalette never rebuilds
  const grassOff = new Float32Array(spots.length * 3);
  spots.forEach(([x, z], i) => {
    const s = 0.5 + rnd() * 0.55;
    dummy.position.set(x, heightAt(x, z) - 0.03, z);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    grassOff[i * 3] = (rnd() - 0.5) * 0.03;
    grassOff[i * 3 + 1] = (rnd() - 0.5) * 0.08;
    grassOff[i * 3 + 2] = (rnd() - 0.5) * 0.08;
    inst.setColorAt(i, paintGrassCol(col, pal, grassOff, i));
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.name = "grass";
  tune.addJob(["grass"], () => {
    for (let i = 0; i < spots.length; i++) {
      inst.setColorAt(i, paintGrassCol(col, pal, grassOff, i));
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  });
  return inst;
}

/** Grass tint for one instance from its stored HSL offsets. */
function paintGrassCol(col: THREE.Color, pal: WorldPalette, off: Float32Array, i: number): THREE.Color {
  return col.copy(new THREE.Color(pal.grass)).offsetHSL(off[i * 3], off[i * 3 + 1], off[i * 3 + 2]);
}

// --- track kit ----------------------------------------------------------------
function chevronTexture(dir: 1 | -1): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#2b2723";
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = "#c98f3c";
  ctx.lineWidth = 14;
  ctx.strokeRect(6, 6, 244, 116);
  ctx.strokeStyle = "#dda24a";
  ctx.lineWidth = 26;
  ctx.lineCap = "square";
  const draw = (cx: number) => {
    ctx.beginPath();
    if (dir > 0) {
      ctx.moveTo(cx - 18, 28);
      ctx.lineTo(cx + 20, 64);
      ctx.lineTo(cx - 18, 100);
    } else {
      ctx.moveTo(cx + 18, 28);
      ctx.lineTo(cx - 20, 64);
      ctx.lineTo(cx + 18, 100);
    }
    ctx.stroke();
  };
  draw(88);
  draw(168);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Asphalt grain: stones, seams and tar lines, so the ground visibly moves under the car. 8 x 8 m. */
function asphaltTexture(): THREE.CanvasTexture {
  const S = 512, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d")!, rnd = mulberry32(77);
  x.fillStyle = "#e6e6e6";
  x.fillRect(0, 0, S, S);
  // soft blotches, drawn wrapped so the tile has no visible edge
  for (let i = 0; i < 46; i++) {
    const px = rnd() * S, py = rnd() * S, r = 24 + rnd() * 70, v = rnd() < 0.5 ? 255 : 150;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      const g = x.createRadialGradient(px + ox, py + oy, 0, px + ox, py + oy, r);
      g.addColorStop(0, `rgba(${v},${v},${v},0.16)`);
      g.addColorStop(1, `rgba(${v},${v},${v},0)`);
      x.fillStyle = g;
      x.fillRect(px + ox - r, py + oy - r, r * 2, r * 2);
    }
  }
  for (let i = 0; i < 9000; i++) {
    const v = Math.floor(120 + rnd() * 135), s = 1 + rnd() * 2.4;
    x.fillStyle = `rgba(${v},${v},${v},${0.25 + rnd() * 0.4})`;
    x.fillRect(rnd() * S, rnd() * S, s, s);
  }
  x.strokeStyle = "rgba(70,70,74,0.5)";
  x.lineWidth = 2;
  for (let i = 0; i < 5; i++) {
    let px = 60 + rnd() * 390, py = 40 + rnd() * 380;
    x.beginPath();
    x.moveTo(px, py);
    for (let k = 0; k < 7; k++) x.lineTo((px += (rnd() - 0.5) * 46), (py += rnd() * 15));
    x.stroke();
  }
  // paving joint across the road
  x.fillStyle = "rgba(80,80,84,0.4)";
  x.fillRect(0, S - 5, S, 3);
  return tiling(c, 1 / 8);
}

/** Faint mottling for the land. 24 x 24 m. */
function groundTexture(): THREE.CanvasTexture {
  const S = 256, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d")!, rnd = mulberry32(78);
  x.fillStyle = "#f0f0f0";
  x.fillRect(0, 0, S, S);
  for (let i = 0; i < 1500; i++) {
    const v = rnd() < 0.5 ? 255 : 170, a = rnd() * 6.3, l = 2 + rnd() * 5, px = rnd() * S, py = rnd() * S;
    x.strokeStyle = `rgba(${v},${v},${v},0.5)`;
    x.lineWidth = 1 + rnd() * 1.6;
    x.beginPath();
    x.moveTo(px, py);
    x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
    x.stroke();
  }
  return tiling(c, 1 / 24);
}

function tiling(c: HTMLCanvasElement, perMetre: number): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(perMetre, perMetre);
  t.anisotropy = 8;
  return t;
}

/** Texture coordinates in metres on the ground plane. */
function planarUv(g: THREE.BufferGeometry): void {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = p.getX(i);
    uv[i * 2 + 1] = p.getZ(i);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

function buildTrackKit(
  pts: [number, number][],
  halfWidth: number,
  ys: number[],
  scenery: Scenery,
  pal: WorldPalette,
  tune: WorldTuneImpl
): THREE.Group {
  const off = (d: number): number[] => ys.map((v) => v + d);
  const g = new THREE.Group();
  g.name = "track-kit";
  const n = pts.length;
  // signed turn per sample (bend vector toward inside of corner)
  const turns: number[] = [];
  const sides: Array<1 | -1 | 0> = [];
  for (let i = 0; i < n; i++) {
    const [x, z] = pts[i];
    const [nx, nz] = pts[(i + 1) % n];
    const [px, pz] = pts[(i - 1 + n) % n];
    const dx = nx - x;
    const dz = nz - z;
    const len = Math.hypot(dx, dz) || 1;
    const [ax, az] = pts[(i + 2) % n];
    const d2x = ax - nx;
    const d2z = az - nz;
    const len2 = Math.hypot(d2x, d2z) || 1;
    const turn = (dx * d2z - dz * d2x) / (len * len2);
    turns.push(turn);
    const bx = px + nx - 2 * x;
    const bz = pz + nz - 2 * z;
    const perpX = -dz / len;
    const perpZ = dx / len;
    sides.push((Math.sign(bx * perpX + bz * perpZ) || 1) as 1 | -1);
  }

  // asphalt
  // Flat track kit uses unlit materials: the reference's road tones are flat
  // and the unlit kit guarantees pixel-level tone control. Terrain/props stay
  // Lambert so the sun and shadows still shape them.
  const roadMat = new THREE.MeshLambertMaterial({ color: pal.road, map: asphaltTexture(), side: THREE.DoubleSide });
  tune.addJob(["road"], () => roadMat.color.set(pal.road));
  const road = new THREE.Mesh(
    ribbonGeo(pts, -halfWidth, halfWidth, ys, () => 1),
    // lit so car/tree shadows fall on it (reference); albedo pre-divided by
    // the warm sun gain so it renders the sampled warm asphalt gray (#4a4846)
    roadMat
  );
  road.receiveShadow = true;
  g.add(road);

  // random asphalt wear: irregular patches + paired tyre streaks at random
  // lateral offsets/lengths (not one continuous stripe); seeded, 2 tones
  {
    const rnd = mulberry32(n * 7919 + 17);
    const runs = (minOn: number, maxOn: number, minOff: number, maxOff: number) => {
      const on = new Uint8Array(n);
      let i = Math.floor(rnd() * maxOff);
      while (i < n) {
        const len = minOn + Math.floor(rnd() * (maxOn - minOn + 1));
        for (let k = 0; k < len && i + k < n; k++) on[i + k] = 1;
        i += len + minOff + Math.floor(rnd() * (maxOff - minOff + 1));
      }
      return (j: number): 1 | 0 => (on[j] ? 1 : 0);
    };
    const tones: THREE.BufferGeometry[][] = [[], []];
    const lim = halfWidth - 1.6;
    // broad faded patches
    for (let b = 0; b < 7; b++) {
      const c = (rnd() * 2 - 1) * lim;
      const w = 0.7 + rnd() * 1.6;
      tones[b % 2].push(ribbonGeo(pts, c - w / 2, c + w / 2, off(0.01 + b * 0.0006), runs(2, 9, 4, 22)));
    }
    // paired tyre streaks (car track width ~1.5 m), longer runs
    for (let t = 0; t < 4; t++) {
      const c = (rnd() * 2 - 1) * (lim - 0.8);
      const w = 0.22 + rnd() * 0.2;
      const mask = runs(3, 10, 6, 26);
      for (const s of [-0.75, 0.75])
        tones[1].push(ribbonGeo(pts, c + s - w / 2, c + s + w / 2, off(0.0145 + t * 0.0004), mask));
    }
    const wornMat = new THREE.MeshLambertMaterial({ color: pal.roadWorn, side: THREE.DoubleSide });
    const darkMat = new THREE.MeshLambertMaterial({ color: pal.roadWorn, side: THREE.DoubleSide });
    const setTones = (): void => {
      // always darker than the asphalt itself, whatever the look's road colour
      wornMat.color.set(pal.road).multiplyScalar(0.84);
      darkMat.color.set(pal.road).multiplyScalar(0.74);
    };
    setTones();
    tune.addJob(["roadWorn", "road"], setTones);
    [wornMat, darkMat].forEach((m, k) => {
      const mesh = new THREE.Mesh(mergeGeos(tones[k]), m);
      mesh.name = k ? "road-streaks" : "road-wear";
      mesh.receiveShadow = true;
      g.add(mesh);
    });
  }

  // crisp white edge lines
  const lineMat = new THREE.MeshBasicMaterial({ color: pal.line, side: THREE.DoubleSide });
  tune.addJob(["line"], () => lineMat.color.set(pal.line));
  const edgeL = new THREE.Mesh(
    ribbonGeo(pts, -(halfWidth - 0.5), -(halfWidth - 0.26), off(0.02), () => 1),
    lineMat
  );
  const edgeR = new THREE.Mesh(
    ribbonGeo(pts, halfWidth - 0.5, halfWidth - 0.26, off(0.02), () => 1),
    lineMat
  );
  g.add(edgeL, edgeR);

  // thin muted-tan gravel shoulder band on outer edges (full loop)
  const shoulderMat = new THREE.MeshLambertMaterial({ color: pal.shoulder, side: THREE.DoubleSide });
  tune.addJob(["shoulder"], () => shoulderMat.color.set(pal.shoulder));
  const shoulder = new THREE.Mesh(
    mergeGeos([
      ribbonGeo(pts, halfWidth, halfWidth + 2.2, off(0.012), () => 1),
      ribbonGeo(pts, -halfWidth - 2.2, -halfWidth, off(0.012), () => 1),
    ]),
    shoulderMat
  );
  shoulder.receiveShadow = true;
  g.add(shoulder);

  // red/white striped curb blocks on the INSIDE (apex) of corners, extended
  // +-8 samples so runs start before and end after each curved section
  const curbMask = turns.map((t) => Math.abs(t) >= 0.025);
  const curbExt = curbMask.map((_, i) => {
    for (let k = -8; k <= 8; k++) {
      if (curbMask[(i + k + n) % n]) return true;
    }
    return false;
  });
  {
    const verts: number[] = [];
    // per-vertex stripe flag (1 = red, 0 = white), stored for live recolour
    const flags: number[] = [];
    const idx: number[] = [];
    let base = 0;
    for (let i = 0; i < n; i++) {
      if (!curbExt[i]) continue;
      const side = sides[i];
      const [x, z] = pts[i];
      const [nx, nz] = pts[(i + 1) % n];
      const dx = nx - x;
      const dz = nz - z;
      const len = Math.hypot(dx, dz) || 1;
      const px = (-dz / len) * side;
      const pz = (dx / len) * side;
      const w0 = halfWidth - 0.7;
      const w1 = halfWidth + 0.95;
      const yA = ys[i] + 0.035;
      const yB = ys[(i + 1) % n] + 0.035;
      verts.push(
        x + px * w0, yA, z + pz * w0,
        nx + px * w0, yB, nz + pz * w0,
        nx + px * w1, yB, nz + pz * w1,
        x + px * w1, yA, z + pz * w1
      );
      const col = i % 2 === 0 ? 1 : 0;
      for (let k = 0; k < 4; k++) flags.push(col);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      base += 4;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    const curbFlagsAttr = new THREE.BufferAttribute(new Float32Array(verts.length), 3);
    geo.setAttribute("color", curbFlagsAttr);
    const normals: number[] = [];
    for (let i = 0; i < verts.length / 3; i++) normals.push(0, 1, 0);
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(idx);
    const curbMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const curb = new THREE.Mesh(
      geo,
      curbMat
    );
    const flagArr = new Uint8Array(flags);
    const paintCurb = (): void => {
      const red = new THREE.Color(pal.curbRed);
      const white = new THREE.Color(pal.curbWhite);
      for (let v = 0; v < flagArr.length; v++) {
        const cc = flagArr[v] === 1 ? red : white;
        curbFlagsAttr.setXYZ(v, cc.r, cc.g, cc.b);
      }
      curbFlagsAttr.needsUpdate = true;
    };
    paintCurb();
    tune.addJob(["curbRed", "curbWhite"], paintCurb);
    g.add(curb);
  }

  // wooden double guardrail on OUTER corner edges (scenery rail segments)
  const railMat = new THREE.MeshLambertMaterial({ color: pal.rail, flatShading: true });
  const postMat = new THREE.MeshLambertMaterial({ color: pal.railPost, flatShading: true });
  tune.addJob(["rail"], () => railMat.color.set(pal.rail));
  tune.addJob(["railPost"], () => postMat.color.set(pal.railPost));
  const railGeo = new THREE.BoxGeometry(0.12, 0.27, 1);
  const postGeo = new THREE.BoxGeometry(0.22, 1.45, 0.22);
  const railSpots: Array<{ x: number; z: number; y: number; len: number; rot: number }> = [];
  const postSpots: Array<{ x: number; z: number; y: number }> = [];
  for (const r of scenery.rails) {
    const dx = r.bx - r.ax;
    const dz = r.bz - r.az;
    const len = Math.hypot(dx, dz) || 1;
    const rot = Math.atan2(dx, dz);
    const yBase = scenery.heightAt((r.ax + r.bx) / 2, (r.az + r.bz) / 2);
    railSpots.push({ x: (r.ax + r.bx) / 2, z: (r.az + r.bz) / 2, y: yBase + 0.62, len: len * 1.06, rot });
    railSpots.push({ x: (r.ax + r.bx) / 2, z: (r.az + r.bz) / 2, y: yBase + 1.02, len: len * 1.06, rot });
    const nPosts = Math.max(1, Math.round(len / 3));
    for (let k = 0; k < nPosts; k++) {
      const t = k / nPosts;
      postSpots.push({ x: r.ax + dx * t, z: r.az + dz * t, y: yBase });
    }
  }
  const railInst = new THREE.InstancedMesh(railGeo, railMat, Math.max(1, railSpots.length));
  const postInst = new THREE.InstancedMesh(postGeo, postMat, Math.max(1, postSpots.length));
  const dummy = new THREE.Object3D();
  railSpots.forEach((r, i) => {
    dummy.position.set(r.x, r.y, r.z);
    dummy.rotation.set(0, r.rot, 0);
    dummy.scale.set(1, 1, r.len);
    dummy.updateMatrix();
    railInst.setMatrixAt(i, dummy.matrix);
  });
  postSpots.forEach((p, i) => {
    dummy.position.set(p.x, p.y + 0.72, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    postInst.setMatrixAt(i, dummy.matrix);
  });
  railInst.instanceMatrix.needsUpdate = true;
  postInst.instanceMatrix.needsUpdate = true;
  railInst.castShadow = true;
  postInst.castShadow = true;
  postInst.count = postSpots.length;
  g.add(railInst, postInst);

  // yellow double-chevron boards at sharp bends (scenery sign anchors)
  const faceMats = {
    1: new THREE.MeshLambertMaterial({ map: chevronTexture(1) }),
    "-1": new THREE.MeshLambertMaterial({ map: chevronTexture(-1) }),
  };
  const backMat = new THREE.MeshLambertMaterial({ color: 0x3b322a });
  const boardGeo = new THREE.BoxGeometry(2.6, 1.3, 0.12);
  const poleGeo = new THREE.BoxGeometry(0.14, 2.1, 0.14);
  for (const s of scenery.signs) {
    // tangent from nearest sample: pole offset + board facing
    let bi = 0;
    let best = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const ddx = pts[i][0] - s.x;
      const ddz = pts[i][1] - s.z;
      const q = ddx * ddx + ddz * ddz;
      if (q < best) {
        best = q;
        bi = i;
      }
    }
    const [tx0, tz0] = pts[bi];
    const [tx1, tz1] = pts[(bi + 1) % pts.length];
    const tdx = tx1 - tx0;
    const tdz = tz1 - tz0;
    const tl = Math.hypot(tdx, tdz) || 1;
    const tX = tdx / tl;
    const tZ = tdz / tl;
    const h = scenery.heightAt(s.x, s.z);
    for (const off of [-0.9, 0.9]) {
      const pole = new THREE.Mesh(poleGeo, postMat);
      pole.position.set(s.x + tX * off, h + 1.05, s.z + tZ * off);
      g.add(pole);
    }
    const board = new THREE.Mesh(boardGeo, [
      backMat, backMat, backMat, backMat,
      s.dir > 0 ? faceMats[1] : faceMats[-1],
      backMat,
    ]);
    board.position.set(s.x, h + 2.35, s.z);
    board.lookAt(s.x - tX * 4, h + 2.35, s.z - tZ * 4);
    g.add(board);
  }

  // start/finish: chequered line across the road + gantry arch (legs collide, see scenery.posts)
  {
    const G = scenery.gantry;
    const y0 = ys[0];
    // rotation.y maps local +x to (cos y, 0, -sin y): point local +x across the road (perp)
    const yaw = Math.atan2(-G.pz, G.px);
    // chequered strip: 2 rows of squares, 1 m each, spanning the asphalt
    const cells = Math.round(halfWidth * 2);
    const cw = (halfWidth * 2) / cells;
    const checks = new THREE.Group();
    checks.name = "finish-line";
    for (const [k, color] of [0xf2efe8, 0x1b1c20].entries()) {
      const squares: THREE.BufferGeometry[] = [];
      for (let i = 0; i < cells; i++) {
        for (let r = 0; r < 2; r++) {
          if ((i + r) % 2 !== k) continue;
          const sq = new THREE.PlaneGeometry(cw, 0.9);
          sq.rotateX(-Math.PI / 2);
          sq.translate(-halfWidth + cw * (i + 0.5), 0, (r - 0.5) * 0.9);
          squares.push(sq);
        }
      }
      const m = new THREE.Mesh(mergeGeos(squares), new THREE.MeshLambertMaterial({ color }));
      m.receiveShadow = true;
      checks.add(m);
    }
    checks.position.set(G.x, y0 + 0.028, G.z);
    checks.rotation.y = yaw;
    g.add(checks);

    // gantry: two legs + top beam + chequered banner, flat-shaded low-poly
    const arch = new THREE.Group();
    arch.name = "finish-gantry";
    const legMat = new THREE.MeshLambertMaterial({ color: 0x3a3d44, flatShading: true });
    const beamMat = new THREE.MeshLambertMaterial({ color: 0xc9564a, flatShading: true });
    const H = 7.4;
    const bannerW = G.half * 1.15;
    const legGeo = new THREE.BoxGeometry(0.5, H, 0.5);
    legGeo.translate(0, H / 2, 0);
    for (const sd of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(sd * G.half, 0, 0);
      leg.castShadow = true;
      arch.add(leg);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(G.half * 2 + 0.6, 0.55, 0.6), beamMat);
    beam.position.set(0, H, 0);
    beam.castShadow = true;
    arch.add(beam);
    // banner below the beam: chequered canvas texture with "FINISH"
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 64;
    const x2 = c.getContext("2d")!;
    for (let i = 0; i < 32; i++) for (let r = 0; r < 4; r++) {
      x2.fillStyle = (i + r) % 2 ? "#18191d" : "#f4f1ea";
      x2.fillRect(i * 16, r * 16, 16, 16);
    }
    x2.fillStyle = "rgba(24,25,29,0.92)";
    x2.fillRect(176, 6, 160, 52);
    x2.fillStyle = "#f4f1ea";
    x2.font = "bold 40px 'Roboto Condensed', 'Arial Narrow', sans-serif";
    x2.textAlign = "center";
    x2.textBaseline = "middle";
    x2.fillText("FINISH", 256, 33);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(bannerW, bannerW / 8),
      new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide })
    );
    banner.position.set(0, H - 0.28 - bannerW / 16, 0);
    arch.add(banner);
    arch.position.set(G.x, y0 - 0.2, G.z);
    arch.rotation.y = yaw;
    g.add(arch);
  }
  return g;
}

// --- lights -------------------------------------------------------------------
/**
 * Warm golden-hour rig: soft warm hemisphere ambient + low shadow-casting
 * sun with long soft shadows. Exported separately, but buildWorld() already
 * adds it to the returned group — do not add both.
 */
export function buildWorldLights(center: [number, number] = [0, 0]): THREE.Group {
  const g = new THREE.Group();
  g.name = "world-lights";
  const hemi = new THREE.HemisphereLight(0xbae8ff, 0xffc26e, 2.65); // user-tuned
  g.add(hemi);
  // physical light units (three >= r155 divides irradiance by PI): ~1.4x
  // albedo on flat ground, ~2x on sun-facing slopes = golden-hour contrast
  const sun = new THREE.DirectionalLight(0xff9f30, 9.7); // user-tuned
  sun.position.set(center[0] + 230, 88, center[1] + 95);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.normalBias = 0.06;
  sun.shadow.camera.left = -SHADOW_RANGE;
  sun.shadow.camera.right = SHADOW_RANGE;
  sun.shadow.camera.top = SHADOW_RANGE;
  sun.shadow.camera.bottom = -SHADOW_RANGE;
  // a tight depth range: the bias is a share of it, and over 890 m it moved
  // every shadow half a metre away from its car
  sun.shadow.camera.near = 120;
  sun.shadow.camera.far = 480;
  sun.shadow.bias = -0.00025;
  const target = new THREE.Object3D();
  target.position.set(center[0], 0, center[1]);
  g.add(target);
  sun.target = target;
  g.add(sun);
  // stash the actual light objects for the live tune API (tune.hemi/sun)
  g.userData.hemi = hemi;
  g.userData.sun = sun;
  return g;
}

// --- main entry -----------------------------------------------------------------
/**
 * Build the entire game world. The returned group contains every visual plus
 * the light rig (see header comment). Assign createWorldFog() to scene.fog.
 */
export function buildWorld(opts: WorldOptions): THREE.Group {
  const t0 = performance.now();
  const { points, halfWidth, seed } = opts;
  const rnd = mulberry32(seed);
  // world centroid from the track bbox
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const center: [number, number] = [(minX + maxX) / 2, (minZ + maxZ) / 2];
  // deterministic scenery shared with server collision
  const style = opts.theme && SCENES[opts.theme];
  const scenery = buildScenery(points, halfWidth, seed, center, opts.theme, opts.shape);

  const group = new THREE.Group();
  group.name = "world";

  // live tuning API: created first so every builder can register recolour jobs
  const tune = new WorldTuneImpl();
  const pal = tune.palette;
  // start with the scene's own colours: everything below is painted only once
  Object.assign(pal, style?.look.palette);
  if (style?.look.fog) tune.haze.set(style.look.fog.color);
  if (style?.shore) tune.shore = { color: new THREE.Color(style.shore.color), y: THEMES[opts.theme!].water ?? 0, height: style.shore.height };

  const sky = buildSky(pal);
  tune.addJob(["skyTop", "skyMid", "skyHorizon"], () => sky.userData.recolor());
  group.add(sky);
  const clouds = buildClouds(rnd, pal);
  const recolorClouds = (): void => clouds.userData.recolor();
  tune.addJob(["cloudLit", "cloudShade"], recolorClouds);
  group.add(clouds);
  // three depth layers of individual faceted peaks; dedicated RNG (seed+101)
  // keeps the rest of the world's placement stable
  const mountains = buildMountainRange(center, seed, pal, tune);
  tune.addJob(["mtnLit", "mtnShade", "mtnFar"], () => mountains.userData.recolor());
  // sun moves re-shade the cloud tops and the mountain facets alike
  tune.setOnSunChange(() => {
    recolorClouds();
    mountains.userData.recolor();
  });
  if (style) mountains.scale.y = Math.max(0.01, style.mountains);
  if (style?.mountains !== 0) group.add(mountains);
  console.info(
    "[world] mountain facets: " +
      mountains.children
        .map((m) => `${m.name}=${((m as THREE.Mesh).geometry.attributes.position.count / 3) | 0}`)
        .join(" ")
  );
  const terrain = buildTerrain(scenery, points, halfWidth, seed, center, tune, opts.terrainDetail ?? 1);
  group.add(terrain.far, terrain.inner);
  group.add(buildTrackKit(points, halfWidth, scenery.ys, scenery, pal, tune));
  group.add(buildTreeInstances(scenery.trees, scenery.heightAt, rnd, pal, tune, style?.tree ?? "pine"));
  group.add(buildRockInstances(scenery.rocks, scenery.heightAt, rnd, pal, tune));
  group.add(buildGrass(rnd, points, halfWidth, scenery.heightAt, pal, tune));
  const kit = buildKit(opts.theme, scenery, points, halfWidth);
  group.add(kit.group);
  const deco = opts.theme && buildDeco(opts.theme, scenery, points, center);
  if (deco) group.add(deco.group);
  group.userData.tick = ((dt, camera, px) => {
    kit.tick(dt);
    if (deco) deco.tick(dt, camera, px);
  }) satisfies Deco["tick"];
  const lights = buildWorldLights(center);
  tune.hemi = lights.userData.hemi;
  tune.sun = lights.userData.sun;
  tune.setSunTarget(center[0], 0, center[1]);
  tune.setSunAngles(-124, 19.5); // user-tuned sun direction (also reshades clouds)
  group.add(lights);
  // car-contact sampling surface (see header); stable + cheap per call
  group.userData.heightAt = terrain.heightAt;
  group.userData.scenery = scenery;
  group.userData.tune = tune;
  (window as unknown as { __worldTune?: WorldTune }).__worldTune = tune;
  console.info(`[world] built in ${(performance.now() - t0).toFixed(0)} ms`);
  return group;
}
