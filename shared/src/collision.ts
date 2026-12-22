// Car-vs-scenery collision: uniform spatial hash over circle/segment
// obstacles derived from the shared deterministic scenery lists.
// Server-authoritative; physics stays 2D (x/z) — no height involved.
import type { Scenery } from "./scenery.js";
import type { CarState } from "./physics.js";

/**
 * Car collision shape: a capsule along the heading matching the sports-car
 * body (1.68 m wide x 4.4 m long, measured from the GLBs): radius = half
 * width, axis half-length = half length - radius.
 */
export const CAR_RADIUS = 0.84;
export const CAR_HALF_AXIS = 2.2 - CAR_RADIUS;

/** Obstacle radii measured from the rendered meshes (world.ts). */
export const TRUNK_RADIUS_PER_SCALE = 0.2; // CylinderGeometry bottom radius 0.2 * s
export const RAIL_RADIUS = 0.1; // rail box 0.18 thick
export const SIGN_POLE_RADIUS = 0.1; // pole box 0.14

/** Car capsule axis endpoints in world x/z. */
export function carAxis(car: { x: number; z: number; heading: number }): [number, number, number, number] {
  const fx = Math.sin(car.heading) * CAR_HALF_AXIS;
  const fz = Math.cos(car.heading) * CAR_HALF_AXIS;
  return [car.x - fx, car.z - fz, car.x + fx, car.z + fz];
}

/** Closest points between segments p1-q1 and p2-q2 (2D). Returns [s, t] params. */
export function closestSegSeg(
  p1x: number, p1z: number, q1x: number, q1z: number,
  p2x: number, p2z: number, q2x: number, q2z: number
): [number, number] {
  const d1x = q1x - p1x, d1z = q1z - p1z;
  const d2x = q2x - p2x, d2z = q2z - p2z;
  const rx = p1x - p2x, rz = p1z - p2z;
  const a = d1x * d1x + d1z * d1z;
  const e = d2x * d2x + d2z * d2z;
  const f = d2x * rx + d2z * rz;
  const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  let s: number;
  let t: number;
  if (a <= 1e-9 && e <= 1e-9) return [0, 0];
  if (a <= 1e-9) return [0, clamp(f / e)];
  const c = d1x * rx + d1z * rz;
  if (e <= 1e-9) return [clamp(-c / a), 0];
  const b = d1x * d2x + d1z * d2z;
  const denom = a * e - b * b;
  s = denom > 1e-9 ? clamp((b * f - c * e) / denom) : 0;
  t = (b * s + f) / e;
  if (t < 0) {
    t = 0;
    s = clamp(-c / a);
  } else if (t > 1) {
    t = 1;
    s = clamp((b - c) / a);
  }
  return [s, t];
}
/** Spatial hash cell size (m). */
export const CELL_SIZE = 16;
/** Bounce back off obstacles. */
export const RESTITUTION = 0.2;
/** Speed kept when scraping along an obstacle. */
export const SCRAPE_SPEED_KEEP = 0.9;
export const SCRAPE_LATERAL_KEEP = 0.6;
/** Max positional correction per call — anti-teleport invariant. */
export const MAX_PUSH_PER_CALL = 2;

export type Obstacle =
  | { kind: "circle"; x: number; z: number; r: number }
  | { kind: "seg"; ax: number; az: number; bx: number; bz: number; r: number };

export interface CarBody {
  x: number;
  z: number;
  heading: number;
  speed: number;
  lateral?: number;
  /** Height above the ground, m. */
  air?: number;
}

/** Where a car will be after `t` seconds at its current speed and turn rate. */
export function advanceCar<T extends CarBody>(c: T, yawRate: number, t: number): T {
  const mid = c.heading + (yawRate * t) / 2;
  return { ...c, x: c.x + Math.sin(mid) * c.speed * t, z: c.z + Math.cos(mid) * c.speed * t, heading: c.heading + yawRate * t };
}

/** Body half sizes for car-vs-car contact: the drawn cars are 4.4 m long and 1.8-2.0 m wide. */
export const CAR_HALF_LENGTH = 2.2;
export const CAR_HALF_WIDTH = 0.94;
const CAR_BOUNCE = 0.3;

/** Extra yaw of the drawn body while sliding; contacts use it too, so they match what you see. */
export function driftYaw(lateral: number, speed: number): number {
  const v = Math.abs(speed);
  return v > 4 ? Math.max(-0.4, Math.min(0.4, (lateral / v) * 0.9)) : 0;
}

/**
 * Car-vs-car contact between two boxes: push both apart along the side that
 * was hit and exchange momentum along it (equal masses, slight bounce).
 * Sliding along each other costs nothing. Returns true when they touched.
 */
export function resolveCarPair(a: CarBody, b: CarBody): boolean {
  if (Math.abs((a.air ?? 0) - (b.air ?? 0)) > 1.2) return false; // jumping over it
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (dx * dx + dz * dz > 4 * (CAR_HALF_LENGTH ** 2 + CAR_HALF_WIDTH ** 2)) return false;
  const ha = a.heading + driftYaw(a.lateral ?? 0, a.speed);
  const hb = b.heading + driftYaw(b.lateral ?? 0, b.speed);
  const afx = Math.sin(ha), afz = Math.cos(ha), bfx = Math.sin(hb), bfz = Math.cos(hb);
  const vel = (c: CarBody): [number, number] => {
    const s = Math.sin(c.heading), k = Math.cos(c.heading), l = c.lateral ?? 0;
    return [s * c.speed + k * l, k * c.speed - s * l];
  };
  const [avx, avz] = vel(a);
  const [bvx, bvz] = vel(b);
  let depth = Infinity;
  let best = Infinity;
  let nx = 0;
  let nz = 0;
  for (const [ux, uz] of [[afx, afz], [afz, -afx], [bfx, bfz], [bfz, -bfx]]) {
    const reach = (fx: number, fz: number) =>
      Math.abs(fx * ux + fz * uz) * CAR_HALF_LENGTH + Math.abs(fz * ux - fx * uz) * CAR_HALF_WIDTH;
    const gap = dx * ux + dz * uz;
    const o = reach(afx, afz) + reach(bfx, bfz) - Math.abs(gap);
    if (o <= 0) return false;
    const side = gap < 0 ? -1 : 1;
    // At speed a car sinks metres into the other within one tick, so the
    // shallowest side is not always the one it hit: a side first touched
    // within the last ~1.5 ticks wins, latest touch first.
    const closing = ((avx - bvx) * ux + (avz - bvz) * uz) * side;
    const touched = closing > 0.5 ? o / closing : Infinity;
    const score = touched < 0.05 ? touched : 1 + o;
    if (score < best) {
      best = score;
      depth = o;
      nx = ux * side;
      nz = uz * side;
    }
  }
  a.x -= (nx * depth) / 2;
  a.z -= (nz * depth) / 2;
  b.x += (nx * depth) / 2;
  b.z += (nz * depth) / 2;

  // velocities live in each car's heading frame (forward speed + sideways slip)
  const along = (c: CarBody) => {
    const s = Math.sin(c.heading), k = Math.cos(c.heading);
    return { f: s * nx + k * nz, r: k * nx - s * nz };
  };
  const A = along(a);
  const B = along(b);
  const closing = a.speed * A.f + (a.lateral ?? 0) * A.r - b.speed * B.f - (b.lateral ?? 0) * B.r;
  if (closing > 0) {
    const j = (closing * (1 + CAR_BOUNCE)) / 2;
    a.speed -= j * A.f;
    a.lateral = (a.lateral ?? 0) - j * A.r;
    b.speed += j * B.f;
    b.lateral = (b.lateral ?? 0) + j * B.r;
  }
  return true;
}

export interface CollisionWorld {
  cell: number;
  grid: Map<string, Obstacle[]>;
}

function cellKey(cx: number, cz: number): string {
  return cx + "," + cz;
}

/** Uniform spatial hash; obstacles inserted into every cell their bounds touch. */
export function buildCollisionWorld(scenery: Scenery, cell = CELL_SIZE): CollisionWorld {
  const grid = new Map<string, Obstacle[]>();
  const insert = (o: Obstacle) => {
    let minX: number;
    let maxX: number;
    let minZ: number;
    let maxZ: number;
    if (o.kind === "circle") {
      minX = o.x - o.r;
      maxX = o.x + o.r;
      minZ = o.z - o.r;
      maxZ = o.z + o.r;
    } else {
      minX = Math.min(o.ax, o.bx) - o.r;
      maxX = Math.max(o.ax, o.bx) + o.r;
      minZ = Math.min(o.az, o.bz) - o.r;
      maxZ = Math.max(o.az, o.bz) + o.r;
    }
    const c0 = Math.floor(minX / cell);
    const c1 = Math.floor(maxX / cell);
    const r0 = Math.floor(minZ / cell);
    const r1 = Math.floor(maxZ / cell);
    for (let cx = c0; cx <= c1; cx++) {
      for (let cz = r0; cz <= r1; cz++) {
        const k = cellKey(cx, cz);
        const list = grid.get(k);
        if (list) list.push(o);
        else grid.set(k, [o]);
      }
    }
  };

  // tree trunks (canopy sits above the car): real trunk base radius
  for (const t of scenery.trees) {
    insert({ kind: "circle", x: t.x, z: t.z, r: TRUNK_RADIUS_PER_SCALE * t.s });
  }
  // rock footprints (scenery r matches the rendered horizontal scale)
  for (const r of scenery.rocks) {
    insert({ kind: "circle", x: r.x, z: r.z, r: r.r });
  }
  // guardrails as thin wall segments, both sides
  for (const r of scenery.rails) {
    insert({ kind: "seg", ax: r.ax, az: r.az, bx: r.bx, bz: r.bz, r: RAIL_RADIUS });
  }
  // chevron sign poles (board is above car height)
  for (const p of scenery.posts ?? []) {
    insert({ kind: "circle", x: p.x, z: p.z, r: p.r });
  }
  for (const b of scenery.buttes) insert({ kind: "circle", x: b.x, z: b.z, r: b.r });
  for (const l of scenery.lamps) insert({ kind: "circle", x: l.x, z: l.z, r: 0.15 });
  for (const b of [...scenery.buildings, ...scenery.houses, ...scenery.stands]) {
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [
      b.x + (b.ax * u * b.w - b.az * v * b.d) / 2,
      b.z + (b.az * u * b.w + b.ax * v * b.d) / 2,
    ]);
    c.forEach(([ax, az], i) => {
      const [bx, bz] = c[(i + 1) % 4];
      insert({ kind: "seg", ax, az, bx, bz, r: 0.1 });
    });
  }
  for (const p of scenery.poles) insert({ kind: "circle", x: p.x, z: p.z, r: 0.12 });
  for (const m of scenery.landmarks) insert({ kind: "circle", x: m.x, z: m.z, r: m.r });
  for (const b of scenery.boards) insert({ kind: "seg", ax: b.x - b.px * 4.2, az: b.z - b.pz * 4.2, bx: b.x + b.px * 4.2, bz: b.z + b.pz * 4.2, r: 0.25 });
  for (const s of scenery.signs) {
    insert({ kind: "circle", x: s.x, z: s.z, r: SIGN_POLE_RADIUS });
  }

  return { cell, grid };
}

interface Contact {
  nx: number;
  nz: number;
  pen: number;
}

/** Car capsule vs obstacle: normal points from the obstacle toward the car. */
function contact(car: CarState, o: Obstacle): Contact | null {
  const [ax, az, bx, bz] = carAxis(car);
  // obstacle as a segment (a circle is a zero-length segment)
  const ox0 = o.kind === "circle" ? o.x : o.ax;
  const oz0 = o.kind === "circle" ? o.z : o.az;
  const ox1 = o.kind === "circle" ? o.x : o.bx;
  const oz1 = o.kind === "circle" ? o.z : o.bz;
  const [s, t] = closestSegSeg(ax, az, bx, bz, ox0, oz0, ox1, oz1);
  const cx = ax + (bx - ax) * s;
  const cz = az + (bz - az) * s;
  const px = ox0 + (ox1 - ox0) * t;
  const pz = oz0 + (oz1 - oz0) * t;
  let dx = cx - px;
  let dz = cz - pz;
  const minD = o.r + CAR_RADIUS;
  let d = Math.hypot(dx, dz);
  if (d >= minD) return null;
  if (d < 1e-6) {
    // degenerate: push away from obstacle center toward car center
    dx = car.x - px;
    dz = car.z - pz;
    d = Math.hypot(dx, dz) || 1;
  }
  return { nx: dx / d, nz: dz / d, pen: minD - d };
}

/**
 * Resolve car-vs-scenery contacts in place. Pushes the car out along the
 * contact normal (capped per call), removes the inward velocity component
 * with restitution, then applies scrape friction to speed/lateral.
 */
export function collideCar(car: CarState, world: CollisionWorld): void {
  const cell = world.cell;
  const cx = Math.floor(car.x / cell);
  const cz = Math.floor(car.z / cell);
  // dedupe: obstacles can sit in several cells
  const seen = new Set<Obstacle>();
  let pushBudget = MAX_PUSH_PER_CALL;

  for (let ix = cx - 1; ix <= cx + 1; ix++) {
    for (let iz = cz - 1; iz <= cz + 1; iz++) {
      const list = world.grid.get(cellKey(ix, iz));
      if (!list) continue;
      for (const o of list) {
        if (seen.has(o)) continue;
        seen.add(o);
        const c = contact(car, o);
        if (!c) continue;
        const push = Math.min(c.pen, pushBudget);
        if (push > 0) {
          car.x += c.nx * push;
          car.z += c.nz * push;
          pushBudget -= push;
        }
        // velocity response in heading frame
        const fx = Math.sin(car.heading);
        const fz = Math.cos(car.heading);
        const rx = fz;
        const rz = -fx;
        let vx = fx * car.speed + rx * car.lateral;
        let vz = fz * car.speed + rz * car.lateral;
        const vn = vx * c.nx + vz * c.nz;
        if (vn < 0) {
          vx -= c.nx * vn * (1 + RESTITUTION);
          vz -= c.nz * vn * (1 + RESTITUTION);
          car.speed = (vx * fx + vz * fz) * SCRAPE_SPEED_KEEP;
          car.lateral = (vx * rx + vz * rz) * SCRAPE_LATERAL_KEEP;
        }
        if (pushBudget <= 0) return;
      }
    }
  }
}