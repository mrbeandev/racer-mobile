import { test } from "node:test";
import assert from "node:assert";
import { TRACKS } from "@racer/shared";
import { TrackRuntime } from "@racer/shared";
import { EMPTY_INPUT, makeCar, stepCar } from "@racer/shared";

const track = new TrackRuntime(TRACKS[0]);

test("track samples form a closed loop with checkpoints", () => {
  assert.ok(track.samples.length > 100);
  assert.strictEqual(track.checkpoints.length, TRACKS[0].checkpoints);
  // checkpoint 0 is near a sample point
  const cp0 = track.checkpoints[0];
  assert.ok(Math.hypot(cp0.x - track.samples[0][0], cp0.z - track.samples[0][1]) < 5);
});

test("project() returns small distance on the centerline", () => {
  const [x, z] = track.samples[10];
  const { dist } = track.project(x, z);
  assert.ok(dist < 0.001);
});

test("car accelerates forward under throttle", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  for (let i = 0; i < 60; i++) stepCar(car, { ...EMPTY_INPUT, throttle: 1 }, 1 / 30, track, i * 33);
  assert.ok(car.speed > 5, `expected speed > 5, got ${car.speed}`);
});

test("speed is clamped to max", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  for (let i = 0; i < 30 * 30; i++) stepCar(car, { ...EMPTY_INPUT, throttle: 1 }, 1 / 30, track, i * 33);
  assert.ok(car.speed <= 39.001, `speed ${car.speed} exceeded max`);
});

test("anti-teleport: car never jumps more than maxStepPerTick per tick", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  let prevX = car.x;
  let prevZ = car.z;
  for (let i = 0; i < 300; i++) {
    stepCar(car, { ...EMPTY_INPUT, throttle: 1, steer: 0.5 }, 1 / 30, track, i * 33);
    const d = Math.hypot(car.x - prevX, car.z - prevZ);
    assert.ok(d <= 2.2001, `jumped ${d}m in one tick`);
    prevX = car.x;
    prevZ = car.z;
  }
});

test("driving the checkpoints in order increments lap on completing the loop", () => {
  // Teleport-drive: place car exactly on each checkpoint in order.
  const car = makeCar(track.checkpoints[0].x, track.checkpoints[0].z, 0);
  car.lap = 0;
  car.cp = 1;
  const now0 = 1_000_000;
  for (let i = 1; i < track.checkpoints.length; i++) {
    const cp = track.checkpoints[i];
    car.x = cp.x;
    car.z = cp.z;
    stepCar(car, EMPTY_INPUT, 1 / 30, track, now0 + i * 100);
    assert.strictEqual(car.cp, (i + 1) % track.checkpoints.length, `cp after gate ${i}`);
  }
  // now cross gate 0 (start/finish)
  const cp0 = track.checkpoints[0];
  car.x = cp0.x;
  car.z = cp0.z;
  stepCar(car, EMPTY_INPUT, 1 / 30, track, now0 + 9999);
  assert.strictEqual(car.lap, 1, "lap should be 1 after full loop");
});

test("grid slots are behind the start line and distinct", () => {
  const slots = track.gridSlots();
  assert.strictEqual(slots.length, 8);
  const seen = new Set<string>();
  for (const [x, z] of slots) {
    const key = `${x.toFixed(1)},${z.toFixed(1)}`;
    assert.ok(!seen.has(key), "duplicate grid slot");
    seen.add(key);
  }
});

test("nitro: boosting drains meter and raises accel and top speed", () => {
  const [x, z, h] = track.gridSlots()[0];
  const plain = makeCar(x, z, h);
  const boosted = makeCar(x, z, h);
  assert.strictEqual(boosted.nitro, 1);
  for (let i = 0; i < 30; i++) {
    stepCar(plain, { ...EMPTY_INPUT, throttle: 1 }, 1 / 30, track, i * 33);
    stepCar(boosted, { ...EMPTY_INPUT, throttle: 1, nitro: true }, 1 / 30, track, i * 33);
  }
  assert.ok(boosted.boosting);
  assert.ok(boosted.nitro < 1 - 0.25, `meter should drain ~0.3 over 1s, got ${boosted.nitro}`);
  assert.ok(boosted.speed > plain.speed, "boosted car should accelerate harder");
  // top speed: hold boost on a fresh car with a full meter, placed on-track each tick
  const fast = makeCar(x, z, h);
  fast.speed = 39;
  stepCar(fast, { ...EMPTY_INPUT, throttle: 1, nitro: true }, 1 / 30, track, 0);
  assert.ok(fast.speed > 39, `boost should exceed normal top speed, got ${fast.speed}`);
  assert.ok(fast.speed <= 39 * 1.28 + 0.001);
});

test("nitro: meter regenerates when not boosting", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  car.nitro = 0.2;
  for (let i = 0; i < 30; i++) stepCar(car, EMPTY_INPUT, 1 / 30, track, i * 33);
  assert.ok(!car.boosting);
  assert.ok(Math.abs(car.nitro - 0.25) < 0.005, `expected ~0.25, got ${car.nitro}`);
});

test("nitro: handbrake drifting above 8 m/s charges the meter faster", () => {
  const [x, z, h] = track.gridSlots()[0];
  const drift = makeCar(x, z, h);
  const idle = makeCar(x, z, h);
  drift.nitro = idle.nitro = 0.2;
  drift.speed = idle.speed = 20;
  stepCar(drift, { ...EMPTY_INPUT, handbrake: true }, 1 / 30, track, 0);
  stepCar(idle, EMPTY_INPUT, 1 / 30, track, 0);
  assert.ok(drift.nitro > idle.nitro, "drifting should charge extra");
  assert.ok(Math.abs(drift.nitro - idle.nitro - 0.18 / 30) < 1e-9);
  // below 8 m/s no drift bonus
  const slow = makeCar(x, z, h);
  slow.nitro = 0.2;
  slow.speed = 5;
  stepCar(slow, { ...EMPTY_INPUT, handbrake: true }, 1 / 30, track, 0);
  assert.ok(Math.abs(slow.nitro - (0.2 + 0.05 / 30)) < 1e-9);
});

test("nitro: meter clamps to [0,1] and boost disengages at 0", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  for (let i = 0; i < 90; i++) stepCar(car, EMPTY_INPUT, 1 / 30, track, i * 33);
  assert.strictEqual(car.nitro, 1, "meter must not exceed 1");
  for (let i = 0; i < 30 * 5; i++) stepCar(car, { ...EMPTY_INPUT, throttle: 1, nitro: true }, 1 / 30, track, i * 33);
  assert.ok(car.nitro >= 0 && car.nitro <= 1);
  // after ~3.3s the tank is empty; boost disengages (regen may leave a sliver, never boosting)
  car.nitro = 0;
  stepCar(car, { ...EMPTY_INPUT, throttle: 1, nitro: true }, 1 / 30, track, 0);
  assert.ok(!car.boosting, "no boost with empty meter");
  assert.ok(car.nitro >= 0);
});

test("nitro: anti-teleport clamp still applies while boosting", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  let prevX = car.x;
  let prevZ = car.z;
  for (let i = 0; i < 200; i++) {
    stepCar(car, { ...EMPTY_INPUT, throttle: 1, nitro: true }, 1 / 30, track, i * 33);
    assert.ok(Math.hypot(car.x - prevX, car.z - prevZ) <= 2.2001);
    prevX = car.x;
    prevZ = car.z;
  }
});

test("steering is graded: half steer turns less than full steer at speed", () => {
  const [x, z, h] = track.gridSlots()[0];
  const half = makeCar(x, z, h);
  const full = makeCar(x, z, h);
  half.speed = 25;
  full.speed = 25;
  const h0Half = half.heading;
  const h0Full = full.heading;
  for (let i = 0; i < 15; i++) {
    stepCar(half, { ...EMPTY_INPUT, throttle: 1, steer: 0.5 }, 1 / 30, track, i * 33);
    stepCar(full, { ...EMPTY_INPUT, throttle: 1, steer: 1 }, 1 / 30, track, i * 33);
  }
  const dHalf = Math.abs(half.heading - h0Half);
  const dFull = Math.abs(full.heading - h0Full);
  assert.ok(dFull > 0, "full steer should turn the car");
  assert.ok(dHalf > 0.3 * dFull, `half-steer heading change ${dHalf} too small vs ${dFull}`);
  assert.ok(dHalf < 0.7 * dFull, `half-steer heading change ${dHalf} too large vs ${dFull}`);
});

test("reverse: holding brake at a standstill drives backward, capped", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  for (let i = 0; i < 30 * 4; i++) stepCar(car, { ...EMPTY_INPUT, brake: 1 }, 1 / 30, track, i * 33);
  assert.ok(car.speed < -5, `reverse speed ${car.speed}`);
  assert.ok(car.speed >= -10 - 1e-9);
  // moved opposite to heading
  const back = (car.x - x) * Math.sin(h) + (car.z - z) * Math.cos(h);
  assert.ok(back < -5, `moved backward ${back}`);
});

test("reverse: brake while moving forward still brakes (does not flip instantly)", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  car.speed = 20;
  stepCar(car, { ...EMPTY_INPUT, brake: 1 }, 1 / 30, track, 0);
  assert.ok(car.speed > 0 && car.speed < 20);
});

test("nitro: holding the button on an empty tank never re-fires; releasing re-arms it", () => {
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  const hold = { ...EMPTY_INPUT, throttle: 1, nitro: true };
  let i = 0;
  while (!car.nitroSpent) { stepCar(car, hold, 1 / 60, track, i * 16); assert.ok(++i < 60 * 5, "tank empties"); }
  for (let k = 0; k < 60 * 4; k++) { stepCar(car, hold, 1 / 60, track, 0); assert.ok(!car.boosting, `re-fired after ${k} steps`); }
  assert.ok(car.nitro > 0.15, "it refills while locked");
  stepCar(car, EMPTY_INPUT, 1 / 60, track, 0);
  stepCar(car, hold, 1 / 60, track, 0);
  assert.ok(car.boosting, "a new press boosts again");
});
