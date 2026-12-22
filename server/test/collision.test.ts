import { test } from "node:test";
import assert from "node:assert";
import { buildScenery, getTrack, sampleTrack, sceneryForTrack } from "@racer/shared";
import { TrackRuntime } from "@racer/shared";
import { makeCar } from "@racer/shared";
import {
  CAR_RADIUS,
  RAIL_RADIUS,
  SIGN_POLE_RADIUS,
  TRUNK_RADIUS_PER_SCALE,
  carAxis,
  collideCar,
  resolveCarPair,
} from "@racer/shared";

const DT = 1 / 60;
const track = new TrackRuntime(getTrack("sunset-ridge"));
const world = track.collision;

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const ex = bx - ax;
  const ez = bz - az;
  const l2 = ex * ex + ez * ez || 1;
  let t = ((px - ax) * ex + (pz - az) * ez) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + ex * t), pz - (az + ez * t));
}

/** Distance from a point to the car's capsule axis. */
function distToCar(car: { x: number; z: number; heading: number }, px: number, pz: number): number {
  const [ax, az, bx, bz] = carAxis(car);
  return distToSegment(px, pz, ax, az, bx, bz);
}

test("buildScenery is deterministic (byte-identical lists)", () => {
  const def = getTrack("sunset-ridge");
  const pts = sampleTrack(def, 24);
  const a = buildScenery(pts, def.halfWidth, 7);
  const b = buildScenery(pts, def.halfWidth, 7);
  assert.deepStrictEqual(a.trees, b.trees);
  assert.deepStrictEqual(a.rocks, b.rocks);
  assert.deepStrictEqual(a.rails, b.rails);
  assert.deepStrictEqual(a.signs, b.signs);
  assert.deepStrictEqual(a.ys, b.ys);
  assert.ok(a.trees.length > 50);
  assert.ok(a.rails.length > 0);
  assert.ok(a.signs.length > 0);
});

test("server and client scenery inputs agree via sceneryForTrack", () => {
  // TrackRuntime samples at the same default density the client uses (24)
  const { points, halfWidth, seed, scenery } = sceneryForTrack("sunset-ridge");
  assert.strictEqual(points.length, track.samples.length);
  assert.strictEqual(halfWidth, track.def.halfWidth);
  assert.strictEqual(seed, 7);
  assert.deepStrictEqual(scenery.trees, track.scenery.trees);
});

test("car driving into a tree stops and never ends inside its radius", () => {
  const tree = track.scenery.trees[0];
  const r = TRUNK_RADIUS_PER_SCALE * tree.s;
  const car = makeCar(tree.x, tree.z + 8, Math.PI); // forward = -z, toward the tree
  car.speed = 15;
  let minDist = Infinity;
  for (let k = 0; k < 240; k++) {
    car.x += Math.sin(car.heading) * car.speed * DT;
    car.z += Math.cos(car.heading) * car.speed * DT;
    collideCar(car, world);
    const d = distToCar(car, tree.x, tree.z);
    minDist = Math.min(minDist, d);
    assert.ok(d >= r + CAR_RADIUS - 1e-6, `inside trunk radius: ${d} < ${r + CAR_RADIUS}`);
    assert.ok(car.speed <= 15 + 1e-9);
  }
  assert.ok(minDist >= r + CAR_RADIUS - 1e-6);
  // the car lost its speed against the trunk
  assert.ok(car.speed < 5, `speed after impact: ${car.speed}`);
});

test("guardrail is not passable from either side", () => {
  const rail = track.scenery.rails[0];
  const mx = (rail.ax + rail.bx) / 2;
  const mz = (rail.az + rail.bz) / 2;
  const ex = rail.bx - rail.ax;
  const ez = rail.bz - rail.az;
  const len = Math.hypot(ex, ez) || 1;
  const nx = -ez / len;
  const nz = ex / len;
  for (const side of [1, -1]) {
    const car = makeCar(mx + nx * 5 * side, mz + nz * 5 * side, Math.atan2(-nx * side, -nz * side));
    car.speed = 12;
    for (let k = 0; k < 240; k++) {
      car.x += Math.sin(car.heading) * car.speed * DT;
      car.z += Math.cos(car.heading) * car.speed * DT;
      collideCar(car, world);
      const sideNow = (car.x - mx) * nx + (car.z - mz) * nz;
      assert.ok(
        sideNow * side > 0,
        `car crossed the rail from side ${side}: offset ${sideNow}`
      );
      // car capsule must stay clear of the rail: check both axis ends + center
      const [ax, az, bx, bz] = carAxis(car);
      for (const [px, pz] of [[ax, az], [bx, bz], [car.x, car.z]] as const) {
        const d = distToSegment(px, pz, rail.ax, rail.az, rail.bx, rail.bz);
        assert.ok(d >= RAIL_RADIUS + CAR_RADIUS - 1e-6, `inside rail: ${d}`);
      }
    }
  }
});

test("chevron sign post blocks the car", () => {
  const sign = track.scenery.signs[0];
  const r = SIGN_POLE_RADIUS;
  const car = makeCar(sign.x, sign.z + 5, Math.PI);
  car.speed = 10;
  for (let k = 0; k < 120; k++) {
    car.x += Math.sin(car.heading) * car.speed * DT;
    car.z += Math.cos(car.heading) * car.speed * DT;
    collideCar(car, world);
    const d = distToCar(car, sign.x, sign.z);
    assert.ok(d >= r + CAR_RADIUS - 1e-6, `inside sign post: ${d}`);
  }
});

test("side impact: car parked broadside next to a tree stops at body width, not a fat circle", () => {
  const tree = track.scenery.trees[0];
  const r = TRUNK_RADIUS_PER_SCALE * tree.s;
  // car heading +x, slides sideways (-z) into the trunk
  const car = makeCar(tree.x, tree.z + 4, Math.PI / 2);
  for (let k = 0; k < 200; k++) {
    car.z -= 0.05;
    collideCar(car, world);
  }
  const gap = Math.abs(car.z - tree.z);
  assert.ok(Math.abs(gap - (r + CAR_RADIUS)) < 0.06, `side gap ${gap} vs ${r + CAR_RADIUS}`);
});

test("head-on: nose stops at the trunk (half car length), not at the centre", () => {
  const tree = track.scenery.trees.find((t) => [...track.scenery.trees, ...track.scenery.rocks, ...track.scenery.houses].every((o) => (o.x === t.x && o.z === t.z) || Math.hypot(o.x - t.x, o.z - t.z) > 16))!;
  const r = TRUNK_RADIUS_PER_SCALE * tree.s;
  const car = makeCar(tree.x, tree.z + 8, Math.PI);
  for (let k = 0; k < 400; k++) {
    car.z -= 0.05;
    collideCar(car, world);
  }
  const gap = Math.abs(car.z - tree.z);
  assert.ok(Math.abs(gap - (2.2 + r)) < 0.06, `nose gap ${gap} vs ${2.2 + r}`);
});

test("collision world hashes every obstacle and a free car is untouched", () => {
  assert.ok(world.grid.size > 0);
  const car = makeCar(track.samples[10][0], track.samples[10][1], 0);
  car.speed = 8;
  const bx = car.x;
  const bz = car.z;
  collideCar(car, world);
  // centerline is clear of obstacles: no push, no speed change
  assert.strictEqual(car.x, bx);
  assert.strictEqual(car.z, bz);
  assert.strictEqual(car.speed, 8);
});
test("car-vs-car: overlapping pair is pushed apart and closing speed damped", () => {
  const a = { x: 0, z: 0, heading: 0, speed: 20 };
  const b = { x: 0, z: 3.6, heading: Math.PI, speed: 20 };
  resolveCarPair(a, b);
  const sep = Math.hypot(b.x - a.x, b.z - a.z);
  assert.ok(sep > 4.3, `expected push-apart, got ${sep}`);
  assert.ok(a.speed < 20, `a closing speed should damp, got ${a.speed}`);
  assert.ok(b.speed < 20, `b closing speed should damp, got ${b.speed}`);

  // far apart: no change
  const c = { x: 0, z: 0, heading: 0, speed: 10 };
  const d = { x: 0, z: 10, heading: 0, speed: 10 };
  resolveCarPair(c, d);
  assert.deepStrictEqual([c.x, c.z, c.speed, d.x, d.z, d.speed], [0, 0, 10, 0, 10, 10]);
});

test("car-vs-car: predicted local car cannot pass through a stationary car", () => {
  const a = { x: 0, z: 0, heading: 0, speed: 25 };
  const b = { x: 0, z: 14, heading: 0, speed: 0 };
  for (let i = 0; i < 60; i++) {
    a.z += 25 / 30; // drive straight at the parked car
    resolveCarPair(a, b);
    const sep = Math.hypot(b.x - a.x, b.z - a.z);
    assert.ok(sep > 1.6, `ticked through: sep ${sep.toFixed(2)} at step ${i}`);
    assert.ok(a.z < b.z, `local car passed the obstacle car at step ${i}`);
  }
});

test("car-vs-car: no pass-through at any speed or angle, momentum is shared", () => {
  const step = (c: { x: number; z: number; heading: number; speed: number; lateral?: number }) => {
    const l = c.lateral ?? 0;
    c.x += (Math.sin(c.heading) * c.speed + Math.cos(c.heading) * l) / 30;
    c.z += (Math.cos(c.heading) * c.speed - Math.sin(c.heading) * l) / 30;
  };
  for (const speed of [8, 20, 35, 49]) {
    for (const phase of [0, 0.3, 0.6, 0.9]) {
      // rear-end a slower car
      const a = { x: 0.3, z: phase, heading: 0, speed };
      const b = { x: 0, z: 9, heading: 0, speed: 4 };
      for (let i = 0; i < 60; i++) { step(a); step(b); resolveCarPair(a, b); assert.ok(b.z - a.z > 4.2, `rear-end ${speed}: ${(b.z - a.z).toFixed(2)}`); }
      assert.ok(b.speed > 4 && a.speed < speed && Math.abs(a.speed + b.speed - speed - 4) < 0.01);
      // head-on
      const c = { x: 0, z: phase, heading: 0, speed };
      const d = { x: 0.3, z: 14, heading: Math.PI, speed };
      for (let i = 0; i < 40; i++) { step(c); step(d); resolveCarPair(c, d); assert.ok(d.z - c.z > 4.2, `head-on ${speed}: ${(d.z - c.z).toFixed(2)}`); }
      // T-bone: the hit car is shoved sideways
      const e: { x: number; z: number; heading: number; speed: number; lateral?: number } = { x: -9 + phase, z: 0, heading: Math.PI / 2, speed };
      const f: typeof e = { x: 0, z: 0, heading: 0, speed: 0 };
      let hit = false;
      for (let i = 0; i < 40; i++) { step(e); step(f); hit = resolveCarPair(e, f) || hit; assert.ok(f.x - e.x > 3.0, `t-bone ${speed}: ${(f.x - e.x).toFixed(2)}`); }
      assert.ok(hit && (f.lateral ?? 0) > speed * 0.5);
    }
  }
});

test("car-vs-car: side by side rubbing keeps speed", () => {
  const a = { x: 0, z: 0, heading: 0, speed: 30, lateral: 0 };
  const b = { x: 1.8, z: 0.5, heading: 0, speed: 30, lateral: 0 };
  for (let i = 0; i < 60; i++) resolveCarPair(a, b);
  assert.ok(a.speed > 29.9 && b.speed > 29.9 && b.x - a.x > 1.87);
});
