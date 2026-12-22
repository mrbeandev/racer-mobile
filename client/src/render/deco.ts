// Scene decoration for the themed tracks: tree shapes, water, sky effects,
// buildings and landmarks. Everything is merged or instanced: each builder
// adds one to three draw calls.
import * as THREE from "three";
import { THEMES, mulberry32, type Scenery, type SceneryGantry, type ThemeId } from "@racer/shared";
import { SCENES, type ParticleSpec, type TreeKind } from "./themes.js";

export type Part = [THREE.BufferGeometry, string | number];

/** Merge coloured parts into one flat-shaded, vertex-coloured geometry. */
export function bake(parts: Part[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  for (const [src, color] of parts) {
    const g = src.index ? src.toNonIndexed() : src;
    g.computeVertexNormals();
    c.set(color);
    const P = g.attributes.position.array, N = g.attributes.normal.array;
    for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
    for (let i = 0; i < g.attributes.position.count; i++) col.push(c.r, c.g, c.b);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return out;
}

export const lit = (side: THREE.Side = THREE.FrontSide) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side });
export const glow = (fog = true) => new THREE.MeshBasicMaterial({ vertexColors: true, fog });

/** Move vertices a little; shared corners move together, so nothing cracks. */
export function jitter(g: THREE.BufferGeometry, amount: number): THREE.BufferGeometry {
  const p = g.attributes.position;
  const h = (x: number, y: number, z: number, s: number) => {
    const v = Math.sin(Math.round(x * 50) * 12.9898 + Math.round(y * 50) * 78.233 + Math.round(z * 50) * 37.719 + s * 11.13) * 43758.5453;
    return (v - Math.floor(v) - 0.5) * 2 * amount;
  };
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    p.setXYZ(i, x + h(x, y, z, 1), y + h(x, y, z, 2), z + h(x, y, z, 3));
  }
  return g;
}

export const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
export const cyl = (r0: number, r1: number, h: number, seg: number, x = 0, y = 0, z = 0) => new THREE.CylinderGeometry(r1, r0, h, seg).translate(x, y + h / 2, z);

/** A limb from a to b. */
export function limb(a: [number, number, number], b: [number, number, number], r0: number, r1: number, seg = 5): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A);
  const g = new THREE.CylinderGeometry(r1, r0, d.length(), seg).translate(0, d.length() / 2, 0);
  return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate(...a);
}

const merged = (list: THREE.BufferGeometry[]) => {
  const g = bake(list.map((x) => [x, "#fff"]));
  g.deleteAttribute("color");
  return g;
};

/** Trunk + foliage for the non-pine trees, in the pine's scale units. */
export function specialTree(kind: Exclude<TreeKind, "pine" | "snowpine">): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry } {
  const ico = (r: number, x: number, y: number, z: number, sy = 0.8) => jitter(new THREE.IcosahedronGeometry(r, 1), r * 0.1).scale(1, sy, 1).translate(x, y, z);
  switch (kind) {
    case "palm": {
      const top: [number, number, number] = [0.75, 4.5, 0];
      const trunk = merged([limb([0, -0.2, 0], [0.12, 1.6, 0], 0.2, 0.15, 6), limb([0.12, 1.55, 0], [0.38, 3.1, 0], 0.15, 0.125, 6), limb([0.38, 3.05, 0], top, 0.125, 0.1, 6)]);
      const fronds: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 9; i++) {
        const long = 1.75 + (i % 3) * 0.2, up = i % 2 ? 0.55 : 0.2;
        // folded leaf: a ridge line with two drooping sides
        const line = [[0, 0, 0.05], [long * 0.35, up, 0.3], [long * 0.72, up * 0.55, 0.27], [long, -0.6, 0.02]];
        const v: number[] = [];
        for (let k = 0; k < 3; k++) {
          const [x0, y0, w0] = line[k], [x1, y1, w1] = line[k + 1];
          for (const s of [1, -1]) v.push(x0, y0, 0, x1, y1, 0, x1, y1 - w1 * 0.55, s * w1, x0, y0, 0, x1, y1 - w1 * 0.55, s * w1, x0, y0 - w0 * 0.55, s * w0);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        fronds.push(g.rotateY((i / 9) * Math.PI * 2 + (i % 2) * 0.2).translate(...top));
      }
      return { trunk, foliage: merged(fronds) };
    }
    case "cactus":
      return {
        trunk: merged([cyl(0.26, 0.2, 0.12, 7)]),
        foliage: merged([
          cyl(0.2, 0.22, 2.1, 8), new THREE.ConeGeometry(0.22, 0.24, 8).translate(0, 2.22, 0),
          limb([0.1, 1, 0], [0.62, 1.12, 0], 0.12, 0.13, 7), limb([0.6, 1.05, 0], [0.64, 1.85, 0], 0.13, 0.11, 7),
          limb([-0.1, 0.75, 0], [-0.52, 0.85, 0], 0.11, 0.12, 7), limb([-0.5, 0.8, 0], [-0.53, 1.4, 0], 0.12, 0.1, 7),
        ]),
      };
    case "dead":
      return {
        trunk: merged([
          limb([0, -0.2, 0], [0.1, 2, 0], 0.2, 0.12), limb([0.1, 1.95, 0], [-0.15, 3.6, 0.1], 0.12, 0.03),
          limb([0.06, 1.4, 0], [0.95, 2.5, 0.2], 0.08, 0.02, 4), limb([0.1, 2, 0], [-0.75, 2.9, -0.35], 0.07, 0.02, 4), limb([0, 2.6, 0], [0.45, 3.4, -0.4], 0.05, 0.015, 4),
        ]),
        foliage: merged([ico(0.22, 0.95, 2.55, 0.2), ico(0.18, -0.75, 2.95, -0.35), ico(0.16, 0.45, 3.45, -0.4)]),
      };
    case "cherry":
      return {
        trunk: merged([limb([0, -0.2, 0], [0.05, 1.3, 0], 0.2, 0.14, 6), limb([0.05, 1.25, 0], [0.7, 2.3, 0.2], 0.11, 0.05), limb([0.05, 1.25, 0], [-0.6, 2.4, -0.2], 0.11, 0.05)]),
        foliage: merged([ico(0.95, 0.85, 2.65, 0.25), ico(0.9, -0.75, 2.75, -0.3), ico(1.05, 0.05, 3.35, 0.05), ico(0.62, 0.15, 2.65, 1), ico(0.6, 0.1, 2.75, -0.95)]),
      };
    case "round":
      return { trunk: merged([cyl(0.16, 0.12, 1.7, 6)]), foliage: merged([ico(1.05, 0, 2.5, 0, 1.15), ico(0.7, 0.25, 3.4, 0.1, 1)]) };
  }
}

/** Water, ice or lava plane with small faceted waves. */
function buildWater(theme: ThemeId, center: [number, number], time: { value: number }): THREE.Mesh | null {
  const w = SCENES[theme].water;
  const level = THEMES[theme].water;
  if (!w || level === undefined) return null;
  const segs = w.waves > 0 ? 130 : 1;
  const g = new THREE.PlaneGeometry(3000, 3000, segs, segs).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshPhongMaterial({ color: w.color, emissive: w.emissive ?? 0x000000, specular: w.emissive ? 0x000000 : 0x99a8b0, shininess: w.shininess, flatShading: true });
  if (w.waves > 0)
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = time;
      sh.vertexShader = "uniform float uTime;\n" + sh.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        transformed.y += ${w.waves.toFixed(2)} * (sin(position.x * 0.21 + uTime * 1.1) + sin(position.z * 0.17 - uTime * 0.8) + sin((position.x + position.z) * 0.31 + uTime * 0.6));`
      );
    };
  const m = new THREE.Mesh(g, mat);
  m.position.set(center[0], level, center[1]);
  m.name = "water";
  return m;
}

function buildParticles(p: ParticleSpec, time: { value: number }): { mesh: THREE.Points; cam: THREE.Vector3; scale: { value: number } } {
  const rnd = mulberry32(99);
  const pos = new Float32Array(p.count * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = rnd();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const cam = new THREE.Vector3();
  const scale = { value: 600 };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: p.glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: time, uCam: { value: cam }, uScale: scale, uVel: { value: new THREE.Vector3(...p.vel) },
      uSway: { value: p.sway }, uSize: { value: p.size }, uColor: { value: new THREE.Color(p.color) },
    },
    // a box of particles that wraps around the camera: no CPU work at all
    vertexShader: `uniform float uTime, uSway, uSize, uScale; uniform vec3 uCam, uVel; varying float vA;
      const vec3 B = vec3(44.0, 20.0, 44.0);
      void main() {
        vec3 w = position * B + uVel * uTime * (0.7 + 0.6 * position.y);
        w.x += sin(uTime * 1.3 + position.z * 40.0) * uSway;
        w.z += cos(uTime * 1.1 + position.x * 40.0) * uSway;
        vec3 d = mod(w - uCam, B) - B * 0.5;
        vec4 mv = viewMatrix * vec4(uCam + d, 1.0);
        vA = smoothstep(22.0, 13.0, length(d.xz)) * smoothstep(0.6, 2.5, -mv.z);
        gl_PointSize = max(1.5, uSize * (0.7 + 0.6 * position.x) * uScale / max(0.5, -mv.z));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform vec3 uColor; varying float vA;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float a = smoothstep(0.5, 0.25, length(q)) * vA;
        if (a < 0.02) discard;
        gl_FragColor = vec4(uColor, a * 0.9);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Points(g, mat);
  mesh.frustumCulled = false;
  mesh.name = "particles";
  return { mesh, cam, scale };
}

function buildStars(): THREE.Points {
  const rnd = mulberry32(5);
  const pos: number[] = [];
  for (let i = 0; i < 500; i++) {
    const a = rnd() * Math.PI * 2, e = 0.18 + rnd() * 1.3;
    pos.push(Math.cos(a) * Math.cos(e) * 1450, Math.sin(e) * 1450, Math.sin(a) * Math.cos(e) * 1450);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xdfe6ff, size: 2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.75, depthWrite: false }));
  m.name = "stars";
  return m;
}

function buildAurora(): THREE.Mesh {
  const pos: number[] = [];
  const col: number[] = [];
  const low = new THREE.Color("#3fe6a0"), high = new THREE.Color("#8a5cf0");
  for (let k = 0; k < 3; k++) {
    const at = (i: number) => {
      const a = -1.3 + k * 0.5 + (i / 70) * 2.4;
      const r = 1050 + k * 90 + Math.sin(i * 0.32 + k) * 70;
      return [Math.cos(a) * r, 250 + k * 45 + Math.sin(i * 0.17 + k * 2) * 40, Math.sin(a) * r, Math.sin((i / 70) * Math.PI) * (0.6 + 0.4 * Math.sin(i * 0.9 + k))] as const;
    };
    for (let i = 0; i < 70; i++) {
      const p = at(i), q = at(i + 1);
      const v = (e: typeof p, top: boolean) => {
        pos.push(e[0], e[1] + (top ? 230 : 0), e[2]);
        const c = top ? high : low;
        col.push(c.r, c.g, c.b, top ? 0 : e[3] * 0.5);
      };
      v(p, false); v(q, false); v(q, true); v(p, false); v(q, true); v(p, true);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  m.name = "aurora";
  return m;
}

/** A single big cone: smoking volcano with lava streams, or a snow-capped peak. */
function buildPeak(kind: "volcano" | "snowcap", x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.name = "peak";
  const rnd = mulberry32(31);
  const H = 290, SEG = 30, ROWS = 11;
  const ring = Array.from({ length: ROWS + 1 }, (_, r) => {
    const t = r / ROWS;
    return Array.from({ length: SEG }, (_, s) => {
      const a = ((s + (r % 2) * 0.5) / SEG) * Math.PI * 2;
      const rad = (340 * Math.pow(1 - t, 1.55) + 42) * (1 + (rnd() - 0.5) * 0.14);
      const y = -20 + H * t + (r === ROWS ? (rnd() - 0.5) * 22 : (rnd() - 0.5) * 9);
      return new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad);
    });
  });
  const rock: number[] = [], rockCol: number[] = [], lava: number[] = [];
  const c = new THREE.Color();
  const face = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, r: number, s: number) => {
    const stream = kind === "volcano" && [3, 11, 12, 19, 25].includes(s) && r > ROWS - 3 - (s % 5);
    const out = stream ? lava : rock;
    for (const v of [a, d, b]) out.push(v.x, v.y, v.z);
    if (stream) return;
    const snowy = kind === "snowcap" && r + (s % 3) * 0.7 > ROWS * 0.62;
    c.set(kind === "volcano" ? "#4c383a" : snowy ? "#fbf6f6" : "#7f8fa8").multiplyScalar(0.92 + rnd() * 0.16);
    for (let k = 0; k < 3; k++) rockCol.push(c.r, c.g, c.b);
  };
  for (let r = 0; r < ROWS; r++)
    for (let s = 0; s < SEG; s++) {
      const n = (s + 1) % SEG, odd = r % 2;
      const [a, b, p, q] = [ring[r][s], ring[r][n], ring[r + 1][s], ring[r + 1][n]];
      if (odd) { face(a, b, q, r, s); face(a, q, p, r, s); }
      else { face(a, b, p, r, s); face(b, q, p, r, s); }
    }
  const mesh = (pos: number[], mat: THREE.Material, col?: number[]) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    if (col) geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    g.add(new THREE.Mesh(geo, mat));
  };
  mesh(rock, lit(THREE.DoubleSide), rockCol);
  if (kind === "volcano") {
    mesh(lava, new THREE.MeshBasicMaterial({ color: 0xff6a22, side: THREE.DoubleSide, fog: false }));
    const crater = new THREE.Mesh(new THREE.CircleGeometry(48, 16).rotateX(-Math.PI / 2).translate(0, H - 34, 0), new THREE.MeshBasicMaterial({ color: 0xffa040, fog: false }));
    const smoke: Part[] = [];
    for (let i = 0; i < 9; i++)
      smoke.push([jitter(new THREE.IcosahedronGeometry(26 + i * 9, 1), 5).translate(i * i * 4.2, H + i * 36, -i * 14 + (i % 2) * 18), i < 2 ? "#8a4634" : i < 5 ? "#4e3438" : "#3c2c34"]);
    g.add(crater, new THREE.Mesh(bake(smoke), lit()));
  }
  g.position.set(x, 0, z);
  return g;
}

/** Decorated arch across the road, built along local x. */
function archParts(kind: "rock" | "torii" | "neon", half: number, k: number): { solid: Part[]; glow: Part[]; sign?: string } {
  if (kind === "rock") {
    const path = new THREE.CatmullRomCurve3([[-half, -3], [-half * 0.98, 5], [-half * 0.62, 11.5], [0, 13.6], [half * 0.62, 11.2], [half * 0.98, 5], [half, -3]].map(([x, y]) => new THREE.Vector3(x, y, 0)));
    return { solid: [[jitter(new THREE.TubeGeometry(path, 14, 2.5, 7), 0.45), k % 2 ? "#b8653f" : "#c67748"]], glow: [] };
  }
  if (kind === "torii") {
    const red = "#c8402c", dark = "#33282a";
    return {
      solid: [
        [cyl(0.5, 0.4, 7.4, 10, -half), red], [cyl(0.5, 0.4, 7.4, 10, half), red],
        [cyl(0.62, 0.62, 0.9, 10, -half), dark], [cyl(0.62, 0.62, 0.9, 10, half), dark],
        [box(half * 2 + 1.6, 0.5, 0.5, 0, 5.9), red], [box(0.5, 1.3, 0.4, 0, 6.7), red],
        [box(half * 2 + 3.4, 0.55, 0.8, 0, 7.6), red], [box(half * 2 + 4.2, 0.35, 1.1, 0, 8.05), dark],
        [box(1.8, 0.35, 1.1).rotateZ(0.28).translate(half + 2.7, 8.27, 0), dark], [box(1.8, 0.35, 1.1).rotateZ(-0.28).translate(-half - 2.7, 8.27, 0), dark],
      ],
      glow: [],
    };
  }
  const c = ["#35e8ff", "#ff4fb0", "#ffd34a", "#7dff8a"][k % 4];
  return {
    solid: [[box(0.8, 9, 0.8, -half, 4.5), "#2a2c44"], [box(0.8, 9, 0.8, half, 4.5), "#2a2c44"], [box(half * 2 + 0.8, 2.6, 0.7, 0, 8.4), "#1c1d32"]],
    glow: [
      [box(0.14, 8.4, 0.14, -half + 0.45, 4.2, -0.42), c], [box(0.14, 8.4, 0.14, half - 0.45, 4.2, -0.42), c],
      [box(half * 2, 0.14, 0.14, 0, 7.05, -0.42), c], [box(half * 2, 0.14, 0.14, 0, 9.75, -0.42), c],
      [box(half * 2, 0.14, 0.14, 0, 7.05, 0.42), c], [box(half * 2, 0.14, 0.14, 0, 9.75, 0.42), c],
    ],
    sign: ["NEON NIGHTS", "NITRO ZONE", "MIDNIGHT GP", "FULL THROTTLE"][k % 4],
  };
}

function signTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 80;
  const x = c.getContext("2d")!;
  x.fillStyle = "#14152a";
  x.fillRect(0, 0, 512, 80);
  x.font = "700 58px Roboto, 'Roboto Condensed', sans-serif";
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.shadowColor = "#ff5ab8";
  x.shadowBlur = 16;
  x.fillStyle = "#ffe6f5";
  x.fillText(text, 256, 43);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildArches(kind: "rock" | "torii" | "neon", arches: SceneryGantry[], heightAt: Scenery["heightAt"]): THREE.Group {
  const g = new THREE.Group();
  g.name = "arches";
  arches.forEach((a, k) => {
    const one = new THREE.Group();
    const p = archParts(kind, a.half, k);
    const solid = new THREE.Mesh(bake(p.solid), lit());
    solid.castShadow = true;
    one.add(solid);
    if (p.glow.length) one.add(new THREE.Mesh(bake(p.glow), glow()));
    if (p.sign) {
      const mat = new THREE.MeshBasicMaterial({ map: signTexture(p.sign) });
      for (const back of [0, 1]) {
        const s = new THREE.Mesh(new THREE.PlaneGeometry(13, 2), mat);
        s.position.set(0, 8.4, back ? 0.37 : -0.37);
        s.rotation.y = back ? 0 : Math.PI;
        one.add(s);
      }
    }
    one.position.set(a.x, heightAt(a.x, a.z) - 0.1, a.z);
    one.rotation.y = Math.atan2(-a.pz, a.px);
    g.add(one);
  });
  return g;
}

function buildButtes(sc: Scenery): THREE.InstancedMesh {
  const strata: [number, number, string][] = [[1.02, 0, "#a9573a"], [0.95, 0.3, "#bd6a42"], [0.9, 0.52, "#a04e36"], [0.86, 0.8, "#cb7f50"], [0.8, 1.12, "#ad5a3c"], [0.77, 1.35, "#c87648"]];
  const parts: Part[] = strata.map(([r, y, c], i) => {
    const top = strata[i + 1]?.[1] ?? 1.5;
    return [jitter(new THREE.CylinderGeometry(r * 0.96, r, top - y + 0.02, 11), 0.035).translate(0, (y + top) / 2, 0), c];
  });
  parts.push([jitter(new THREE.CylinderGeometry(1, 1.35, 0.3, 11), 0.05).translate(0, -0.1, 0), "#b8683f"]);
  const m = new THREE.InstancedMesh(bake(parts), lit(), sc.buttes.length);
  const d = new THREE.Object3D();
  sc.buttes.forEach((b, i) => {
    d.position.set(b.x, sc.heightAt(b.x, b.z) - 2, b.z);
    d.rotation.set(0, i * 1.7, 0);
    d.scale.set(b.s, b.s * (0.9 + ((i * 37) % 10) / 11), b.s);
    d.updateMatrix();
    m.setMatrixAt(i, d.matrix);
  });
  m.castShadow = true;
  m.name = "buttes";
  return m;
}

function windowTextures(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const rnd = mulberry32(8);
  const make = (draw: (x: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    draw(c.getContext("2d")!);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  };
  const each = (f: (px: number, py: number) => void) => { for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) f(i * 32 + 7, j * 32 + 6); };
  return {
    map: make((x) => { x.fillStyle = "#c4c6dc"; x.fillRect(0, 0, 256, 256); x.fillStyle = "#3a3f62"; each((px, py) => x.fillRect(px, py, 18, 19)); }),
    emissive: make((x) => {
      x.fillStyle = "#000";
      x.fillRect(0, 0, 256, 256);
      each((px, py) => {
        const v = rnd();
        if (v > 0.5) return;
        x.fillStyle = v < 0.32 ? "#ffcf86" : v < 0.42 ? "#8fd8ff" : "#ff9ad0";
        x.globalAlpha = 0.45 + rnd() * 0.55;
        x.fillRect(px, py, 18, 19);
        x.globalAlpha = 1;
      });
    }),
  };
}

function buildCity(sc: Scenery): THREE.Group {
  const g = new THREE.Group();
  g.name = "city";
  const rnd = mulberry32(17);
  const pos: number[] = [], uv: number[] = [], col: number[] = [], nor: number[] = [];
  const neon: Part[] = [];
  const c = new THREE.Color();
  const tints = ["#6a6e9c", "#8a6a94", "#587a9a", "#7c7cae", "#94708a"];
  const bright = ["#35e8ff", "#ff4fb0", "#ffd34a", "#8a7dff"];
  for (const b of sc.buildings) {
    const y0 = sc.heightAt(b.x, b.z) - 4, y1 = y0 + b.h + 4;
    c.set(tints[Math.floor(rnd() * tints.length)]).multiplyScalar(0.8 + rnd() * 0.4);
    const corner = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [b.x + (b.ax * u * b.w - b.az * v * b.d) / 2, b.z + (b.az * u * b.w + b.ax * v * b.d) / 2]);
    const shift = Math.floor(rnd() * 8) / 8;
    corner.forEach(([ax, az], i) => {
      const [bx, bz] = corner[(i + 1) % 4];
      const len = Math.hypot(bx - ax, bz - az), n = [(bz - az) / len, 0, -(bx - ax) / len];
      const U = Math.round(len / 3.2) / 8, V = (y1 - y0) / 27;
      const P = (x: number, z: number, y: number, u: number, v: number) => { pos.push(x, y, z); uv.push(u + shift, v); nor.push(...n); col.push(c.r, c.g, c.b); };
      P(ax, az, y0, 0, 0); P(bx, bz, y1, U, V); P(bx, bz, y0, U, 0);
      P(ax, az, y0, 0, 0); P(ax, az, y1, 0, V); P(bx, bz, y1, U, V);
    });
    for (const [i, j, k] of [[0, 2, 1], [0, 3, 2]])
      for (const q of [i, j, k]) { pos.push(corner[q][0], y1, corner[q][1]); uv.push(0.004, 0.004); nor.push(0, 1, 0); col.push(c.r * 0.6, c.g * 0.6, c.b * 0.6); }
    // glowing edges on some of them
    if (rnd() < 0.5) {
      const color = bright[Math.floor(rnd() * 4)];
      const yaw = Math.atan2(-b.az, b.ax);
      if (rnd() < 0.55) for (const side of [-1, 1]) for (const [w, d, ox, oz] of [[b.w + 0.3, 0.3, 0, (side * b.d) / 2], [0.3, b.d + 0.3, (side * b.w) / 2, 0]])
        neon.push([box(w, 0.35, d, ox, 0, oz).rotateY(yaw).translate(b.x, y1 - 0.4, b.z), color]);
      else for (const [x, z] of corner.slice(0, 2)) neon.push([box(0.35, b.h * 0.8, 0.35, x, y1 - b.h * 0.42, z), color]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  const tex = windowTextures();
  const walls = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex.map, emissiveMap: tex.emissive, emissive: 0xffffff, vertexColors: true, side: THREE.DoubleSide }));
  walls.name = "buildings";
  g.add(walls);
  if (neon.length) g.add(new THREE.Mesh(bake(neon), glow()));
  return g;
}

let poolTex: THREE.CanvasTexture | null = null;
function poolTexture(): THREE.CanvasTexture {
  if (poolTex) return poolTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d")!;
  const r = x.createRadialGradient(32, 32, 2, 32, 32, 32);
  r.addColorStop(0, "#fff");
  r.addColorStop(0.5, "#666");
  r.addColorStop(1, "#000");
  x.fillStyle = r;
  x.fillRect(0, 0, 64, 64);
  return (poolTex = new THREE.CanvasTexture(c));
}
const poolMaterial = (color: string, opacity: number) =>
  new THREE.MeshBasicMaterial({ map: poolTexture(), color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });

let beamMat: THREE.MeshBasicMaterial | null = null;
/** Two beams that start at the lamps, widen and fade out: a round pool looked like a disc hovering in front of the car. */
function beamMaterial(): THREE.MeshBasicMaterial {
  if (beamMat) return beamMat;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 128;
  const x = c.getContext("2d")!;
  const img = x.createImageData(64, 128);
  for (let row = 0; row < 128; row++) {
    const t = 1 - (row + 0.5) / 128; // 0 at the car, 1 at the far end
    const spread = 0.05 + t * 0.26;
    const along = Math.min(1, t / 0.06) * Math.pow(1 - t, 1.3);
    for (let col = 0; col < 64; col++) {
      const u = ((col + 0.5) / 64) * 2 - 1;
      const beam = (at: number) => Math.exp(-(((u - at) / spread) ** 2));
      const edge = Math.min(1, (1 - Math.abs(u)) * 6);
      const v = 255 * along * edge * Math.min(1, beam(-0.17 - t * 0.1) + beam(0.17 + t * 0.1));
      const i = (row * 64 + col) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  beamMat = poolMaterial("#ffe2a8", 0.5);
  beamMat.map = new THREE.CanvasTexture(c);
  return beamMat;
}

/** Light on the road ahead of a car (local +z). */
export function headlightPool(): THREE.Mesh {
  // the plane's top edge (v = 1) ends up at -z, so turn it to face away from the car
  const m = new THREE.Mesh(new THREE.PlaneGeometry(8, 20).rotateX(-Math.PI / 2).rotateY(Math.PI), beamMaterial());
  m.position.set(0, 0.08, 12.1);
  return m;
}

function buildLamps(sc: Scenery): THREE.Group {
  const g = new THREE.Group();
  g.name = "lamps";
  const n = sc.lamps.length;
  const post = new THREE.InstancedMesh(bake([[cyl(0.13, 0.08, 7, 6), "#4a4e70"], [box(0.12, 0.12, 2.6, 0, 6.95, 1.2), "#4a4e70"]]), lit(), n);
  const head = new THREE.InstancedMesh(box(0.34, 0.12, 1, 0, 6.85, 2.2), new THREE.MeshBasicMaterial({ color: 0xffe9c0 }), n);
  const pool = new THREE.InstancedMesh(new THREE.PlaneGeometry(13, 13).rotateX(-Math.PI / 2).translate(0, 0.14, 3.6), poolMaterial("#ffc98a", 0.36), n);
  const d = new THREE.Object3D();
  sc.lamps.forEach((l, i) => {
    d.position.set(l.x, sc.heightAt(l.x, l.z), l.z);
    d.rotation.set(0, Math.atan2(l.px, l.pz), 0);
    d.updateMatrix();
    for (const m of [post, head, pool]) m.setMatrixAt(i, d.matrix);
  });
  g.add(post, head, pool);
  return g;
}

function buildBalloons(count: number, center: [number, number]): THREE.Mesh {
  const rnd = mulberry32(12);
  const parts: Part[] = [];
  const sets = [["#e2553c", "#f6e2c0"], ["#2f8f8a", "#f2c14e"], ["#e8a13a", "#8c3b4a"], ["#4a6fb0", "#f6e2c0"]];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rnd() * 0.5, r = 170 + rnd() * 260, s = 9 + rnd() * 6;
    const at = [center[0] + Math.cos(a) * r, 65 + rnd() * 75, center[1] + Math.sin(a) * r] as const;
    for (let k = 0; k < 10; k++) {
      const g = new THREE.SphereGeometry(1, 1, 7, (k / 10) * Math.PI * 2, Math.PI / 5, 0, Math.PI * 0.86);
      const p = g.attributes.position;
      for (let v = 0; v < p.count; v++) if (p.getY(v) < 0) p.setY(v, p.getY(v) * 1.35); // pear shape
      parts.push([g.scale(s, s, s).translate(...at), sets[i % 4][k % 2]]);
    }
    parts.push([box(s * 0.28, s * 0.22, s * 0.28, at[0], at[1] - s * 1.75, at[2]), "#6d4a30"]);
  }
  const m = new THREE.Mesh(bake(parts), lit(THREE.DoubleSide));
  m.name = "balloons";
  return m;
}

/** Lighthouse, sailing boats and beach umbrellas on the sea side. */
function buildSeaside(sc: Scenery, points: [number, number][], center: [number, number], water: number): THREE.Mesh {
  const rnd = mulberry32(23);
  const shoreZ = Math.min(...points.map((p) => p[1])); // the sea lies toward -z
  const parts: Part[] = [];
  const lx = center[0] + 165, lz = shoreZ - 95;
  parts.push([jitter(new THREE.IcosahedronGeometry(17, 1), 2).scale(1.2, 0.55, 1).translate(lx, water, lz), "#9c8e80"]);
  for (let i = 0; i < 5; i++) parts.push([cyl(4.2 - i * 0.45, 3.75 - i * 0.45, 6, 12, lx, water + 7 + i * 6, lz), i % 2 ? "#f6f1e6" : "#e2553c"]);
  parts.push([cyl(3, 3, 0.8, 12, lx, water + 37, lz), "#3c4450"], [cyl(1.7, 1.7, 3, 8, lx, water + 37.8, lz), "#ffe9a8"], [new THREE.ConeGeometry(2.4, 2.4, 10).translate(lx, water + 42, lz), "#c8402c"]);
  for (let i = 0; i < 7; i++) {
    const s = 1.6 + rnd() * 1.6, yaw = rnd() * 6.3, bx = center[0] - 260 + i * 90 + rnd() * 40, bz = shoreZ - 130 - rnd() * 260;
    const put = (g: THREE.BufferGeometry, c: string) => parts.push([g.scale(s, s, s).rotateY(yaw).translate(bx, water, bz), c]);
    put(new THREE.CylinderGeometry(1.1, 0.6, 1.2, 6).scale(1, 1, 2.7).translate(0, 0.5, 0), i % 2 ? "#f6f1e6" : "#d8583f");
    put(cyl(0.08, 0.08, 7, 5, 0, 1), "#7a5a40");
    const sail = new THREE.BufferGeometry();
    sail.setAttribute("position", new THREE.Float32BufferAttribute([0, 2, 0.2, 0, 7.8, 0.1, 0.5, 2, 3, 0, 2, -0.2, 0.4, 2, -2.2, 0, 7, -0.1], 3));
    put(sail, "#fffaf0");
  }
  for (let i = 0; i < 26; i++) {
    const x = center[0] - 210 + i * 16 + rnd() * 9, z = shoreZ - 24 - rnd() * 22, y = sc.heightAt(x, z);
    if (y < water + 1 || points.some((p) => Math.hypot(p[0] - x, p[1] - z) < 20)) continue;
    parts.push([cyl(0.06, 0.06, 2.4, 5, x, y, z), "#f6f1e6"], [new THREE.ConeGeometry(1.7, 0.8, 8).translate(x, y + 2.5, z), ["#e2553c", "#f2c14e", "#2f9aa8"][i % 3]], [box(0.9, 0.12, 2, x + 1.6, y + 0.2, z), "#f0e6d0"]);
  }
  const m = new THREE.Mesh(bake(parts), lit(THREE.DoubleSide));
  m.name = "seaside";
  return m;
}

export interface Deco {
  group: THREE.Group;
  /** Advance the animations; pxHeight = drawing buffer height. */
  tick: (dt: number, camera: THREE.PerspectiveCamera, pxHeight: number) => void;
}

/** Everything a scene adds on top of the usual world. */
export function buildDeco(theme: ThemeId, sc: Scenery, points: [number, number][], center: [number, number]): Deco {
  const S = SCENES[theme];
  const group = new THREE.Group();
  group.name = "deco";
  const time = { value: 0 };
  const add = (o: THREE.Object3D | null) => { if (o) group.add(o); };
  add(buildWater(theme, center, time));
  const stars = S.stars ? buildStars() : null;
  const aurora = S.aurora ? buildAurora() : null;
  add(stars);
  add(aurora);
  // ahead of the starting grid, a little to the side
  if (S.peak) add(buildPeak(S.peak, center[0] + 610, center[1] - 330));
  if (S.arch) add(buildArches(S.arch, sc.arches, sc.heightAt));
  if (sc.buttes.length) add(buildButtes(sc));
  if (sc.buildings.length) add(buildCity(sc));
  if (sc.lamps.length) add(buildLamps(sc));
  const balloons = S.balloons ? buildBalloons(S.balloons, center) : null;
  add(balloons);
  if (S.seaside) add(buildSeaside(sc, points, center, THEMES[theme].water!));
  const dust = S.particles ? buildParticles(S.particles, time) : null;
  add(dust?.mesh ?? null);
  return {
    group,
    tick(dt, camera, pxHeight) {
      time.value += dt;
      if (dust) {
        dust.cam.copy(camera.position);
        dust.scale.value = pxHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
      }
      if (balloons) balloons.position.y = Math.sin(time.value * 0.25) * 3;
      if (aurora) (aurora.material as THREE.MeshBasicMaterial).opacity = 0.75 + 0.25 * Math.sin(time.value * 0.5);
    },
  };
}
