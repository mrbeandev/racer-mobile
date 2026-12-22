// Man-made things around every track: jump ramps, bridges, villages,
// grandstands, billboards, landmarks. Positions and collision shapes come from
// the shared scenery; this file only decides what they look like. Everything
// static is baked into a few meshes, moving parts are separate.
import * as THREE from "three";
import { mulberry32, type Scenery, type SceneryBuilding, type ThemeId } from "@racer/shared";
import { bake, box, cyl, glow, jitter, limb, lit, type Part } from "./deco.js";

type Pt = [number, number];

interface KitStyle {
  house: "gable" | "flat" | "hip";
  walls: string[];
  roofs: string[];
  window: string;
  /** Windows shine (night scenes). */
  lit?: boolean;
  bridge: { arch: string; stone: string };
  ramp: [string, string];
  bushes: string[];
  bushSize: number;
}

const STYLES: Record<ThemeId | "alpine", KitStyle> = {
  alpine: { house: "gable", walls: ["#d9c4a0", "#a9764c", "#e6d8bc"], roofs: ["#8c3f30", "#5d4a40", "#a5533a"], window: "#4f6a78", bridge: { arch: "#8a5a3c", stone: "#a3968a" }, ramp: ["#e8862e", "#3a3f48"], bushes: ["#6d8436", "#86913c", "#e0b84a", "#d9705a"], bushSize: 0.8 },
  coast: { house: "flat", walls: ["#fbf6ea", "#ffd9b0", "#f7b7a0", "#a8dcd8", "#fff0c4"], roofs: ["#e2714c", "#d9583f", "#3f9aa6"], window: "#3f7f94", bridge: { arch: "#f7f3e8", stone: "#d8cbb4" }, ramp: ["#ff7a4c", "#f7f3e8"], bushes: ["#5f9a40", "#7fb04a", "#ff6fa0", "#ffb03c"], bushSize: 0.9 },
  desert: { house: "flat", walls: ["#d99a68", "#c98458", "#e6b484"], roofs: ["#8b5236", "#a5623c"], window: "#4a3a34", bridge: { arch: "#a8452c", stone: "#b8704a" }, ramp: ["#f2b04a", "#5d3a2a"], bushes: ["#a59a4c", "#8d8a44", "#c2a25a"], bushSize: 0.6 },
  snow: { house: "gable", walls: ["#8a5c42", "#a5714e", "#70493a"], roofs: ["#f4f6fb", "#e8edf6"], window: "#ffd488", lit: true, bridge: { arch: "#8a97b4", stone: "#8d93a8" }, ramp: ["#e0483f", "#f4f5f9"], bushes: ["#f2f5fb", "#dfe7f3", "#4d7a62"], bushSize: 0.9 },
  city: { house: "flat", walls: ["#5a5e80"], roofs: ["#33365a"], window: "#8fd8ff", lit: true, bridge: { arch: "#ff4fb0", stone: "#44486a" }, ramp: ["#35e8ff", "#1c1d32"], bushes: ["#3f8a78", "#2f6f70"], bushSize: 0.7 },
  volcano: { house: "gable", walls: ["#5a4c4a", "#6c5a52"], roofs: ["#3a2e30", "#4a3432"], window: "#ffb45a", lit: true, bridge: { arch: "#4a3a3c", stone: "#5a4a4a" }, ramp: ["#ff7a2c", "#2c2426"], bushes: ["#4a3a38", "#6a4030", "#c0522a"], bushSize: 0.6 },
  blossom: { house: "hip", walls: ["#f3e8d8", "#e6d2b4", "#d9bfa0"], roofs: ["#4a4f63", "#5b4a52", "#394a58"], window: "#7a5a44", bridge: { arch: "#c8402c", stone: "#a59c90" }, ramp: ["#d8473c", "#f5ece4"], bushes: ["#ffa8c0", "#86a84a", "#ff86a8", "#fff0f4"], bushSize: 0.85 },
};

export interface Kit {
  group: THREE.Group;
  tick: (dt: number) => void;
}

/** Triangle roof with its ridge along x. */
function prism(w: number, h: number, d: number): THREE.BufferGeometry {
  const x = w / 2, z = d / 2;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([
    -x, 0, z, x, 0, z, x, h, 0, -x, 0, z, x, h, 0, -x, h, 0,
    x, 0, -z, -x, 0, -z, -x, h, 0, x, 0, -z, -x, h, 0, x, h, 0,
    x, 0, z, x, 0, -z, x, h, 0, -x, 0, -z, -x, 0, z, -x, h, 0,
    -x, 0, -z, x, 0, -z, x, 0, z, -x, 0, -z, x, 0, z, -x, 0, z,
  ], 3));
  return g;
}

/** Hipped roof with wide eaves. */
const hip = (w: number, h: number, d: number) => {
  const g = new THREE.CylinderGeometry(0.28, 0.7072, 1, 4).toNonIndexed();
  return g.rotateY(Math.PI / 4).scale(w, h, d).translate(0, h / 2, 0);
};

/** Turn parts from a building's own axes into the world. */
function place(parts: Part[], x: number, y: number, z: number, yaw: number, out: Part[]): void {
  for (const [g, c] of parts) out.push([g.rotateY(yaw).translate(x, y, z), c]);
}
const yawOf = (ax: number, az: number) => Math.atan2(-az, ax);

function house(b: SceneryBuilding, S: KitStyle, rnd: () => number, solid: Part[], shine: Part[], y: number): void {
  const pick = (a: string[]) => a[Math.floor(rnd() * a.length)];
  const wall = pick(S.walls), roof = pick(S.roofs), p: Part[] = [], w: Part[] = [];
  const { w: W, d: D, h: H } = b;
  p.push([box(W, H + 2.5, D, 0, H / 2 - 1.25, 0), wall], [box(W + 0.3, 0.7, D + 0.3, 0, 0.1, 0), "#8f8579"]);
  const floors = H > 5 ? 2 : 1;
  for (let f = 0; f < floors; f++)
    for (const s of [1, -1])
      for (let i = 0; i < 3; i++) {
        const wx = (i - 1) * W * 0.3, wy = 1.9 + f * 2.8;
        if (f === 0 && i === 1) p.push([box(1.2, 2.2, 0.16, wx, 1.15, (s * D) / 2), "#5a3d2e"]);
        else {
          p.push([box(1.5, 1.4, 0.12, wx, wy, (s * D) / 2), "#f4ede0"]);
          w.push([box(1.2, 1.1, 0.2, wx, wy, (s * D) / 2), S.window]);
        }
      }
  if (S.house === "gable") {
    p.push([prism(W + 1.4, 3.1, D + 1.8).translate(0, H - 0.1, 0), roof], [box(0.8, 2.4, 0.8, W * 0.28, H + 2.2, D * 0.18), "#7d6a60"]);
    p.push([box(W * 0.7, 0.15, 1.1, 0, H * 0.55, D / 2 + 0.5), "#7a5138"], [box(W * 0.7, 0.7, 0.1, 0, H * 0.55 + 0.4, D / 2 + 1), "#8d6144"]);
  } else if (S.house === "hip") {
    p.push([hip(W + 3, 2.4, D + 3).translate(0, H - 0.1, 0), roof], [box(W * 0.45, 0.35, 0.4, 0, H + 2.4, 0), "#2c2f3a"]);
    if (floors > 1) p.push([hip(W + 2.6, 1, D + 2.6).translate(0, 2.9, 0), roof]);
  } else {
    p.push([box(W + 0.5, 0.5, D + 0.5, 0, H + 0.2, 0), roof], [box(W * 0.4, 1.7, D * 0.45, -W * 0.2, H + 1.2, 0), wall]);
    for (const s of [1, -1]) {
      // striped awning over the ground floor
      for (let i = 0; i < 6; i++) p.push([box(W / 6, 0.12, 1.7).rotateX(s * 0.32).translate((i - 2.5) * (W / 6), 2.95, s * (D / 2 + 0.75)), i % 2 ? "#fbf6ea" : roof]);
    }
  }
  place(p, b.x, y, b.z, yawOf(b.ax, b.az), solid);
  place(w, b.x, y, b.z, yawOf(b.ax, b.az), S.lit ? shine : solid);
}

const CROWD = ["#e2553c", "#f2c14e", "#2f9aa8", "#f6f1e6", "#4a6fb0", "#8a5ab0", "#5fae5a", "#e8862e"];

function stand(b: Scenery["stands"][number], rnd: () => number, solid: Part[], y: number): void {
  const p: Part[] = [], s = b.side;
  for (let k = 0; k < 5; k++) {
    const z = s * (-b.d / 2 + 0.9 + k * 1.6), top = 0.9 + k * 0.95;
    p.push([box(b.w, top + 2, 1.6, 0, top / 2 - 1, z), k % 2 ? "#8b929c" : "#a3aab3"]);
    for (let i = 0; i < 25; i++) {
      if (rnd() < 0.18) continue;
      const x = (i - 12) * 1.02 + (rnd() - 0.5) * 0.3, up = rnd() < 0.2 ? 0.35 : 0;
      p.push([box(0.5, 0.75 + up, 0.4, x, top + 0.38 + up / 2, z), CROWD[Math.floor(rnd() * 8)]], [box(0.3, 0.3, 0.3, x, top + 0.95 + up, z), ["#e8b890", "#a8744e", "#f0cba8"][Math.floor(rnd() * 3)]]);
    }
  }
  const back = s * (b.d / 2 + 0.2);
  for (const x of [-b.w / 2 + 0.5, 0, b.w / 2 - 0.5]) p.push([box(0.35, 9, 0.35, x, 3.5, back), "#4a515c"]);
  for (let i = 0; i < 10; i++) p.push([box(b.w / 10, 0.25, b.d + 1.6).rotateX(s * -0.12).translate((i - 4.5) * (b.w / 10), 8.2, s * 0.2), i % 2 ? "#f6f1e6" : "#d9483a"]);
  p.push([box(b.w, 0.9, 0.15, 0, 0.5, s * (-b.d / 2 - 0.1)), "#2c4066"]);
  place(p, b.x, y, b.z, yawOf(b.ax, b.az), solid);
}

function adTexture(): THREE.CanvasTexture {
  const ads: [string, string, string][] = [["NITRO+", "#d9483a", "#fff2d8"], ["POLY GP", "#22304a", "#f2b04a"], ["TURBO TYRES", "#f2c14e", "#2b2723"], ["STRIKER MOTORS", "#f4efe4", "#e2662c"]];
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 832;
  const x = c.getContext("2d")!;
  ads.forEach(([text, bg, fg], i) => {
    const y = i * 208;
    x.fillStyle = bg;
    x.fillRect(0, y, 512, 208);
    x.fillStyle = fg;
    x.globalAlpha = 0.16;
    for (let k = -2; k < 9; k++) {
      x.beginPath();
      x.moveTo(k * 90, y + 208); x.lineTo(k * 90 + 40, y + 208); x.lineTo(k * 90 + 160, y); x.lineTo(k * 90 + 120, y);
      x.fill();
    }
    x.globalAlpha = 1;
    x.fillRect(0, y + 178, 512, 12);
    let size = 110;
    do x.font = `italic 700 ${size}px Roboto, sans-serif`; while (x.measureText(text).width > 460 && (size -= 4) > 20);
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillText(text, 256, y + 98);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function boards(sc: Scenery, solid: Part[]): THREE.Mesh {
  const pos: number[] = [], uv: number[] = [];
  sc.boards.forEach((b, i) => {
    const y = sc.heightAt(b.x, b.z), nx = -b.pz, nz = b.px;
    place([[box(0.3, 6, 0.3, -2.8, 1.2, 0), "#5a5f68"], [box(0.3, 6, 0.3, 2.8, 1.2, 0), "#5a5f68"], [box(8.7, 3.7, 0.24, 0, 4.3, 0), "#3a3f48"]], b.x, y, b.z, yawOf(b.px, b.pz), solid);
    const v0 = 1 - ((i % 4) + 1) / 4, v1 = v0 + 0.25;
    for (const s of [1, -1]) {
      const P = (u: number, h: number) => {
        pos.push(b.x + b.px * u * 4.2 * s + nx * 0.14 * s, y + 4.3 + h * 1.68, b.z + b.pz * u * 4.2 * s + nz * 0.14 * s);
        uv.push(u > 0 ? 1 : 0, h > 0 ? v1 : v0);
      };
      P(-1, -1); P(1, -1); P(1, 1); P(-1, -1); P(1, 1); P(-1, 1);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: adTexture(), side: THREE.DoubleSide }));
}

/** Drivable wedge with arrow stripes, built from the same surface the physics uses. */
function ramps(sc: Scenery, S: KitStyle, halfWidth: number, solid: Part[], shine: Part[]): void {
  const A = 10, C = 12, W = halfWidth + 0.35;
  for (const r of sc.ramps) {
    const at = (a: number, c: number, lift = 0.035): [number, number, number] => {
      const along = (a / A) * r.len * 0.9995, side = (c / C) * 2 * W - W;
      const x = r.x + r.dx * along + r.dz * side, z = r.z + r.dz * along - r.dx * side;
      return [x, sc.groundAt(x, z) + lift, z];
    };
    const strip: [number[], number[]] = [[], []];
    for (let a = 0; a < A; a++)
      for (let c = 0; c < C; c++) {
        const p = [at(a, c), at(a + 1, c), at(a + 1, c + 1), at(a, c + 1)];
        // chevrons pointing up the ramp
        const k = Math.floor((a + Math.abs(c + 0.5 - C / 2) * 0.8) / 2) % 2;
        strip[k].push(...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]);
      }
    strip.forEach((v, k) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
      solid.push([g, S.ramp[k]]);
    });
    // back wall under the lip and both sides
    const wall: number[] = [];
    const down = (p: [number, number, number]): [number, number, number] => [p[0], sc.heightAt(p[0], p[2]) - 0.3, p[2]];
    const quad = (p: [number, number, number], q: [number, number, number]) => { const a = down(p), b = down(q); wall.push(...p, ...a, ...b, ...p, ...b, ...q); };
    for (let c = 0; c < C; c++) quad(at(A, c), at(A, c + 1));
    for (let a = 0; a < A; a++) { quad(at(a, 0), at(a + 1, 0)); quad(at(a, C), at(a + 1, C)); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(wall, 3));
    solid.push([g, "#4a4f58"]);
    // marker towers with a light on both sides of the lip
    for (const s of [-1, 1]) {
      const side = s * (halfWidth + 2.4), x = r.x + r.dx * r.len + r.dz * side, z = r.z + r.dz * r.len - r.dx * side, y = sc.heightAt(x, z);
      for (let k = 0; k < 4; k++) solid.push([box(0.5, 1.1, 0.5, x, y + 0.55 + k * 1.1, z), S.ramp[k % 2]]);
      shine.push([new THREE.OctahedronGeometry(0.45).translate(x, y + 4.9, z), "#ffe08a"]);
    }
  }
}

/** Deck, piers down into the water or gorge, and an arch with hangers on each side. */
function bridges(sc: Scenery, S: KitStyle, pts: Pt[], halfWidth: number, solid: Part[]): void {
  const n = pts.length, E = halfWidth + 2.2;
  for (const b of sc.bridges) {
    const count = b.to - b.from;
    const rib = Array.from({ length: count + 1 }, (_, k) => {
      const i = (b.from + k) % n, [x, z] = pts[i], [px, pz] = pts[(i - 1 + n) % n], [nx, nz] = pts[(i + 1) % n];
      const l = Math.hypot(nx - px, nz - pz) || 1;
      return { x, z, y: sc.ys[i], sx: -(nz - pz) / l, sz: (nx - px) / l };
    });
    const v: number[] = [];
    const P = (r: (typeof rib)[number], side: number, dy: number) => [r.x + r.sx * side, r.y + dy, r.z + r.sz * side];
    for (let k = 0; k < count; k++)
      for (const [s0, y0, s1, y1] of [[E, 0.02, E, -1.5], [-E, 0.02, -E, -1.5], [E, -1.5, E * 0.55, -2.3], [-E, -1.5, -E * 0.55, -2.3], [E * 0.55, -2.3, -E * 0.55, -2.3]]) {
        const a = P(rib[k], s0, y0), c = P(rib[k + 1], s0, y0), d = P(rib[k + 1], s1, y1), e = P(rib[k], s1, y1);
        v.push(...a, ...c, ...d, ...a, ...d, ...e);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    solid.push([g, S.bridge.stone]);
    for (let k = 5; k < count - 3; k += 9) {
      const r = rib[k], foot = Math.min(sc.bedAt(r.x, r.z), r.y - 3) - 2, h = r.y - 2 - foot;
      const yaw = yawOf(r.sx, r.sz);
      place([[box(E * 1.5, 1.3, 2.4, 0, h - 0.4, 0), S.bridge.stone], [box(2.2, h, 2, -E * 0.5, h / 2, 0), S.bridge.stone], [box(2.2, h, 2, E * 0.5, h / 2, 0), S.bridge.stone]], r.x, foot, r.z, yaw, solid);
    }
    const rise = Math.min(15, count * 0.32);
    for (const s of [1, -1]) {
      const top = (k: number): [number, number, number] => {
        const t = k / count, r = rib[k];
        return [r.x + r.sx * s * (E + 0.3), r.y - 0.6 + rise * 4 * t * (1 - t), r.z + r.sz * s * (E + 0.3)];
      };
      for (let k = 0; k < count; k += 2) solid.push([limb(top(k), top(Math.min(count, k + 2)), 0.42, 0.42, 6), S.bridge.arch]);
      for (let k = 4; k < count - 3; k += 4) {
        const a = top(k);
        solid.push([limb([a[0], rib[k].y, a[2]], a, 0.09, 0.09, 4), S.bridge.arch]);
      }
    }
    for (const k of [Math.round(count * 0.35), Math.round(count * 0.5), Math.round(count * 0.65)]) {
      const r = rib[k], t = k / count, y = r.y - 0.6 + rise * 4 * t * (1 - t);
      if (y - r.y > 6.5) solid.push([limb([r.x + r.sx * E, y, r.z + r.sz * E], [r.x - r.sx * E, y, r.z - r.sz * E], 0.3, 0.3, 6), S.bridge.arch]);
    }
  }
}

function landmarks(sc: Scenery, S: KitStyle, rnd: () => number, group: THREE.Group, solid: Part[], shine: Part[]): ((dt: number) => void)[] {
  const moving: ((dt: number) => void)[] = [];
  const spinner = (parts: Part[], shiny: Part[], at: [number, number, number], yaw: number, speed: number) => {
    const holder = new THREE.Group(), rotor = new THREE.Group();
    if (parts.length) {
      const m = new THREE.Mesh(bake(parts), lit(THREE.DoubleSide));
      m.castShadow = true;
      rotor.add(m);
    }
    if (shiny.length) rotor.add(new THREE.Mesh(bake(shiny), glow()));
    holder.position.set(...at);
    holder.rotation.y = yaw;
    holder.add(rotor);
    group.add(holder);
    rotor.rotation.z = rnd() * 6;
    moving.push((dt) => { rotor.rotation.z += dt * speed; });
  };
  sc.landmarks.forEach((m, idx) => {
    const y = sc.heightAt(m.x, m.z), p: Part[] = [], g: Part[] = [];
    const out = (dx: number, dy: number, dz: number): [number, number, number] => [m.x + Math.cos(m.yaw) * dx + Math.sin(m.yaw) * dz, y + dy, m.z - Math.sin(m.yaw) * dx + Math.cos(m.yaw) * dz];
    switch (m.kind) {
      case "ferris": {
        const R = 17, H = 20.5;
        for (const z of [-2.4, 2.4]) for (const x of [-9, 9]) p.push([limb([x, -1, z * 1.6], [0, H, z], 0.55, 0.4, 6), "#f4efe4"]);
        p.push([box(22, 1.2, 10, 0, 0.2, 0), "#c9bfae"], [box(6, 3, 3, -8, 2, 6), "#e2553c"]);
        const wheel: Part[] = [], lights: Part[] = [];
        for (const z of [-1.5, 1.5]) wheel.push([new THREE.TorusGeometry(R, 0.28, 5, 36).translate(0, 0, z), "#f4efe4"], [new THREE.TorusGeometry(R * 0.55, 0.18, 4, 24).translate(0, 0, z), "#e8e0d0"]);
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
          for (const z of [-1.5, 1.5]) wheel.push([limb([0, 0, z], [c * R, s * R, z], 0.12, 0.12, 4), "#e8e0d0"]);
          wheel.push([new THREE.IcosahedronGeometry(1.75, 1).translate(c * (R + 0.4), s * (R + 0.4), 0), CROWD[i % 8]]);
          lights.push([new THREE.OctahedronGeometry(0.4).translate(c * R, s * R, 1.9), i % 2 ? "#ffe08a" : "#ff8ac0"]);
        }
        wheel.push([new THREE.CylinderGeometry(1.5, 1.5, 5, 10).rotateX(Math.PI / 2), "#d9483a"]);
        spinner(wheel, lights, out(0, H, 0), m.yaw, 0.14);
        break;
      }
      case "hotel": {
        const floors = 5 + ((idx * 5) % 9), H = floors * 3.1, wall = S.walls[idx % S.walls.length];
        p.push([box(16, H + 4, 11, 0, H / 2 - 2, 0), wall], [box(17.5, 0.7, 12.5, 0, H + 0.2, 0), "#f4efe4"], [box(6, 2.6, 5, 2, H + 1.6, 0), wall], [box(19, 3.8, 14, 0, 1.4, 0), "#f0e2c8"]);
        for (let f = 1; f < floors; f++) for (const s of [1, -1]) {
          p.push([box(16.4, 0.3, 1.8, 0, f * 3.1 + 0.4, s * 6.1), "#fffaf0"]);
          for (let i = 0; i < 5; i++) p.push([box(2, 1.9, 0.2, (i - 2) * 3.1, f * 3.1 + 1.6, s * 5.52), S.window]);
        }
        p.push([box(9, 1.6, 0.4, 0, H + 1.4, 6.1), S.roofs[idx % S.roofs.length]]);
        break;
      }
      case "turbine": {
        const H = 34;
        p.push([cyl(1.3, 0.65, H + 2, 10, 0, -2), "#f4f0e8"], [box(1.8, 1.8, 4.6, 0, H + 0.3, 0.4), "#e8e2d6"]);
        const blades: Part[] = [];
        for (let k = 0; k < 3; k++) blades.push([box(1.1, 14, 0.25, 0.2, 7.4, 0).applyMatrix4(new THREE.Matrix4().makeRotationZ((k * Math.PI * 2) / 3)), "#faf6ee"]);
        blades.push([new THREE.IcosahedronGeometry(1.1, 1), "#d9583f"]);
        spinner(blades, [], out(0, H + 0.3, 3), m.yaw, 0.9 + rnd() * 0.5);
        break;
      }
      case "watertower": {
        for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push([limb([x * 2.6, -1, z * 2.6], [x * 1.9, 9, z * 1.9], 0.22, 0.2, 5), "#6d452e"]);
        for (const h of [3, 6]) p.push([box(4.8, 0.18, 0.18, 0, h, 2.3), "#6d452e"], [box(4.8, 0.18, 0.18, 0, h, -2.3), "#6d452e"]);
        p.push([cyl(3.2, 3.2, 5, 12, 0, 9), "#a8623e"], [cyl(3.35, 3.35, 0.35, 12, 0, 10), "#5d3a2a"], [cyl(3.35, 3.35, 0.35, 12, 0, 12.6), "#5d3a2a"], [new THREE.ConeGeometry(3.8, 2.2, 12).translate(0, 15.1, 0), "#7d3a26"]);
        break;
      }
      case "windmill": {
        p.push([cyl(3.4, 2.2, 12.5, 8, 0, -1), "#f0e6d2"], [cyl(3.5, 3.4, 1.8, 8, 0, -1), "#9a8c7c"], [new THREE.ConeGeometry(2.9, 2.8, 8).translate(0, 12.8, 0), "#8c3f30"], [box(1.4, 2.4, 0.3, 0, 1.4, 3.1), "#6d452e"], [box(1, 1.2, 0.3, 0, 6.5, 2.7), "#4f6a78"]);
        const sails: Part[] = [];
        for (let k = 0; k < 4; k++) {
          const M = new THREE.Matrix4().makeRotationZ((k * Math.PI) / 2);
          sails.push([box(0.24, 8.2, 0.2, 0, 4.1, 0).applyMatrix4(M), "#6d4a30"], [box(1.7, 6.2, 0.08, 0.95, 5, 0).applyMatrix4(M), "#f7f0e0"]);
        }
        spinner(sails, [], out(0, 11, 3.1), m.yaw, 0.55);
        break;
      }
      case "gondola": {
        p.push([box(9, 5, 9, 0, 1.5, 0), S.walls[0]], [prism(11, 3.6, 11.5).translate(0, 4, 0), S.roofs[0]], [box(4, 3.4, 0.3, 0, 1.6, 4.6), "#3a4450"]);
        const from = out(0, 7.5, 0), far = 190, end = out(0, 0, -far);
        end[1] = Math.max(sc.heightAt(end[0], end[2]) + 22, from[1] + 55);
        const line = (t: number, side: number): [number, number, number] => [from[0] + (end[0] - from[0]) * t + Math.cos(m.yaw) * side, from[1] + (end[1] - from[1]) * t - Math.sin(t * Math.PI) * 7, from[2] + (end[2] - from[2]) * t - Math.sin(m.yaw) * side];
        for (const side of [-2.4, 2.4]) for (let k = 0; k < 14; k++) solid.push([limb(line(k / 14, side), line((k + 1) / 14, side), 0.09, 0.09, 4), "#2f3542"]);
        for (const t of [0.4, 0.75]) {
          const q = line(t, 0), h = sc.heightAt(q[0], q[2]) - 2;
          solid.push([limb([q[0], h, q[2]], q, 0.9, 0.5, 6), "#6d7488"], [box(6.4, 0.5, 0.7).rotateY(m.yaw).translate(q[0], q[1], q[2]), "#6d7488"]);
        }
        solid.push([limb([end[0], sc.heightAt(end[0], end[2]) - 2, end[2]], end, 1.4, 0.9, 6), "#6d7488"]);
        for (let k = 0; k < 6; k++) {
          const cab = new THREE.Mesh(bake([[box(2, 2.1, 2.6, 0, -2.6, 0), k % 2 ? "#e0483f" : "#f2c14e"], [box(2.08, 0.9, 2.68, 0, -2.3, 0), "#2f3f52"], [box(0.14, 1.6, 0.14, 0, -0.8, 0), "#2f3542"]]), lit());
          cab.rotation.y = m.yaw;
          group.add(cab);
          let u = k / 6;
          moving.push((dt) => { u = (u + dt * 0.012) % 1; cab.position.set(...(u < 0.5 ? line(u * 2, 2.4) : line(2 - u * 2, -2.4))); });
        }
        break;
      }
      case "crystal": {
        const c = ["#ff8a3c", "#b06cff", "#ff5a4c", "#ffc24a"][idx % 4];
        for (let k = 0; k < 5; k++) {
          const s = 0.8 + rnd() * 1.4, a = rnd() * 6.3, d = k ? 1.4 : 0;
          (k % 3 === 2 ? p : g).push([new THREE.OctahedronGeometry(s).scale(0.6, 2.4, 0.6).rotateX((rnd() - 0.5) * 0.9).rotateZ((rnd() - 0.5) * 0.9).translate(Math.cos(a) * d, s * 1.4, Math.sin(a) * d), k % 3 === 2 ? "#3a2c34" : c]);
        }
        break;
      }
      case "pagoda": {
        p.push([box(13, 2.6, 13, 0, 0, 0), "#a59c90"]);
        for (let k = 0; k < 4; k++) {
          const w = 9 - k * 1.5, h = 1.3 + k * 4.1;
          p.push([box(w, 3.4, w, 0, h + 1.7, 0), "#f3e8d8"], [hip(w + 4.4, 1.9, w + 4.4).translate(0, h + 3.1, 0), "#3f4658"]);
          for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push([box(0.45, 3.4, 0.45, (x * w) / 2, h + 1.7, (z * w) / 2), "#c8402c"]);
          g.push([box(1.3, 1.5, w + 0.1, 0, h + 1.7, 0), "#ffd89a"]);
        }
        p.push([cyl(0.2, 0.1, 5, 6, 0, 17.8), "#d9a441"]);
        break;
      }
      case "tower": {
        const H = 120;
        p.push([cyl(6.5, 1.6, H * 0.72, 8, 0, -2), "#4a4e78"], [cyl(7, 9, 5, 16, 0, H * 0.68), "#33365a"], [cyl(9, 5, 4, 16, 0, H * 0.68 + 5), "#4a4e78"], [cyl(1, 0.2, H * 0.3, 6, 0, H * 0.75), "#8a90b8"]);
        for (let k = 0; k < 6; k++) g.push([new THREE.TorusGeometry(6.6 - k * 0.85, 0.2, 4, 20).rotateX(Math.PI / 2).translate(0, 8 + k * 12, 0), k % 2 ? "#35e8ff" : "#ff4fb0"]);
        g.push([new THREE.TorusGeometry(9.1, 0.35, 4, 28).rotateX(Math.PI / 2).translate(0, H * 0.68 + 5, 0), "#ffd34a"], [new THREE.OctahedronGeometry(1.2).translate(0, H * 1.05, 0), "#ff5a6a"]);
      }
    }
    place(p, m.x, y, m.z, m.yaw, solid);
    place(g, m.x, y, m.z, m.yaw, shine);
  });
  return moving;
}

/** Bushes, flowers and tyre stacks: small things that make speed visible. */
function roadside(sc: Scenery, S: KitStyle, pts: Pt[], halfWidth: number, group: THREE.Group): void {
  const rnd = mulberry32(4321), n = pts.length, d = new THREE.Object3D(), c = new THREE.Color();
  const bush = new THREE.InstancedMesh(jitter(new THREE.IcosahedronGeometry(1, 1), 0.14).scale(1, 0.72, 1), new THREE.MeshLambertMaterial({ flatShading: true }), 620);
  let k = 0;
  for (let tries = 0; k < 620 && tries < 2400; tries++) {
    const [x, z] = pts[Math.floor(rnd() * n)], a = rnd() * 6.3, r = halfWidth + 3.4 + rnd() * rnd() * 26;
    // small groups
    const gx = x + Math.cos(a) * r, gz = z + Math.sin(a) * r, color = S.bushes[Math.floor(rnd() * S.bushes.length)];
    for (let j = 0; j < 4 && k < 620; j++) {
      const px = gx + (rnd() - 0.5) * 3.4, pz = gz + (rnd() - 0.5) * 3.4;
      if (pts.some((p) => (p[0] - px) ** 2 + (p[1] - pz) ** 2 < (halfWidth + 3) ** 2)) continue;
      const y = sc.heightAt(px, pz);
      if (y < sc.wet + 0.4) continue;
      d.position.set(px, y + 0.05, pz);
      d.rotation.set(0, rnd() * 6.3, 0);
      d.scale.setScalar(S.bushSize * (0.4 + rnd() * 0.75));
      d.updateMatrix();
      bush.setMatrixAt(k, d.matrix);
      bush.setColorAt(k++, c.set(color).multiplyScalar(0.86 + rnd() * 0.28));
    }
  }
  bush.count = k;
  bush.name = "bushes";
  bush.receiveShadow = true;
  group.add(bush);

  const spots = sc.rails.filter((_, i) => i % 3 === 0);
  const tyre = new THREE.InstancedMesh(bake([0, 1, 2].map((i) => [new THREE.CylinderGeometry(0.46, 0.46, 0.36, 9).translate(0, 0.2 + i * 0.4, 0), "#fff"] as Part)), lit(), Math.max(1, spots.length));
  spots.forEach((r, i) => {
    // just behind the rail, away from the road
    const mx = (r.ax + r.bx) / 2, mz = (r.az + r.bz) / 2;
    let near = pts[0], best = Infinity;
    for (const p of pts) { const q = (p[0] - mx) ** 2 + (p[1] - mz) ** 2; if (q < best) { best = q; near = p; } }
    const l = Math.sqrt(best) || 1, x = mx + ((mx - near[0]) / l) * 0.62, z = mz + ((mz - near[1]) / l) * 0.62;
    d.position.set(x, sc.heightAt(x, z), z);
    d.rotation.set(0, i, 0);
    d.scale.setScalar(1);
    d.updateMatrix();
    tyre.setMatrixAt(i, d.matrix);
    tyre.setColorAt(i, c.set(i % 4 === 0 ? "#d9483a" : i % 4 === 2 ? "#f0ebe0" : "#2f3136"));
  });
  tyre.count = spots.length;
  tyre.castShadow = true;
  group.add(tyre);
}

export function buildKit(theme: ThemeId | undefined, sc: Scenery, pts: Pt[], halfWidth: number): Kit {
  const S = STYLES[theme ?? "alpine"], rnd = mulberry32(2024);
  const group = new THREE.Group();
  group.name = "kit";
  const solid: Part[] = [], shine: Part[] = [], deck: Part[] = [];
  ramps(sc, S, halfWidth, deck, shine);
  bridges(sc, S, pts, halfWidth, deck);
  const low = (b: SceneryBuilding) => Math.min(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => sc.heightAt(b.x + (b.ax * u * b.w - b.az * v * b.d) / 2, b.z + (b.az * u * b.w + b.ax * v * b.d) / 2)));
  for (const h of sc.houses) house(h, S, rnd, solid, shine, (low(h) + sc.heightAt(h.x, h.z)) / 2);
  for (const s of sc.stands) stand(s, rnd, solid, sc.heightAt(s.x, s.z));
  sc.poles.forEach((p, i) => {
    const y = sc.heightAt(p.x, p.z);
    solid.push([cyl(0.11, 0.08, 6.6, 6, p.x, y - 0.3, p.z), "#e8e4da"], [box(1.9, 1.1, 0.06, p.x + 1, y + 5.6, p.z), CROWD[i % 8]]);
  });
  if (sc.boards.length) group.add(boards(sc, solid));
  const moving = landmarks(sc, S, rnd, group, solid, shine);
  roadside(sc, S, pts, halfWidth, group);
  for (const parts of [deck, solid]) {
    if (!parts.length) continue;
    const m = new THREE.Mesh(bake(parts), lit(THREE.DoubleSide));
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  }
  if (shine.length) group.add(new THREE.Mesh(bake(shine), glow()));
  return { group, tick: (dt) => { for (const f of moving) f(dt); } };
}
