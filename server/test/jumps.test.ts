import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_INPUT, PROCEDURAL_TRACKS, TRACKS, TrackRuntime, getTrack, makeCar, stepCar, resolveCarPair } from "@racer/shared";

for (const { id, name } of [...TRACKS, ...PROCEDURAL_TRACKS])
  test(`${name}: every ramp throws the car, which lands on the road`, () => {
    const t = new TrackRuntime(getTrack(id));
    assert.equal(t.scenery.ramps.length, t.def.ramps?.length, "a ramp found no place (the map menu counts them)");
    for (const r of t.scenery.ramps)
      for (const speed of [22, 36, 48]) for (const hz of [30, 60]) {
        const car = makeCar(r.x - r.dx * 14, r.z - r.dz * 14, Math.atan2(r.dx, r.dz));
        car.speed = speed;
        let top = 0, flight = 0, landed = false;
        for (let i = 0; i < hz * 4 && !landed; i++) {
          stepCar(car, { ...EMPTY_INPUT, throttle: 1, nitro: speed > 40 }, 1 / hz, t, 0);
          if ((car.x - r.x) * r.dx + (car.z - r.z) * r.dz < r.len) continue; // not at the lip yet
          top = Math.max(top, car.air);
          if (car.air > 0.12) flight += 1 / hz;
          else if (flight > 0.25) landed = true;
        }
        const off = t.project(car.x, car.z).dist;
        assert.ok(landed && flight > 0.3 && flight < 2 && top > 0.5 && top < 9, `${speed} m/s @${hz}: flight ${flight.toFixed(2)} s, top ${top.toFixed(1)} m, landed ${landed}`);
        assert.ok(off < t.def.halfWidth + 1, `${speed} m/s: landed ${off.toFixed(1)} m from the middle`);
        if (hz === 60) console.log(name.padEnd(20), `ramp ${r.h} m at ${r.at.toFixed(0)} m, ${speed} m/s: ${flight.toFixed(2)} s, ${top.toFixed(1)} m high, ${off.toFixed(1)} m off centre`);
      }
  });

test("slopes: slower uphill, faster downhill; a car in the air passes over another", () => {
  const t = new TrackRuntime(getTrack("red-mesa"));
  const at = (up: boolean) => {
    const ys = t.scenery.ys, n = ys.length;
    let best = 0;
    for (let i = 0; i < n; i++) if ((up ? 1 : -1) * (ys[(i + 12) % n] - ys[i]) > (up ? 1 : -1) * (ys[(best + 12) % n] - ys[best])) best = i;
    const [x, z] = t.samples[best], [nx, nz] = t.samples[(best + 1) % n];
    const car = makeCar(x, z, Math.atan2(nx - x, nz - z));
    car.speed = 25;
    for (let i = 0; i < 15; i++) stepCar(car, { ...EMPTY_INPUT, throttle: 1 }, 1 / 30, t, 0);
    return car.speed;
  };
  assert.ok(at(false) - at(true) > 0.5, `down ${at(false)} up ${at(true)}`);
  const a = { x: 0, z: 0, heading: 0, speed: 30, air: 2 }, b = { x: 0, z: 1, heading: 0, speed: 5, air: 0 };
  assert.equal(resolveCarPair(a, b), false);
  a.air = 0;
  assert.equal(resolveCarPair(a, b), true);
});
