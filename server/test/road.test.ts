import { test } from "node:test";
import assert from "node:assert/strict";
import { BotDriver, PROCEDURAL_TRACKS, TRACKS, TrackRuntime, getTrack, makeCar, stepCar } from "@racer/shared";

for (const { id, name } of [...TRACKS, ...PROCEDURAL_TRACKS]) {
  test(`${name}: the car leaves the road only at ramps`, () => {
    const t = new TrackRuntime(getTrack(id));
    for (const hz of [30, 60]) for (const pace of [0.3, 1]) {
      const [x, z, h] = t.gridSlots()[0];
      const car = makeCar(x, z, h), bot = new BotDriver(t, { pace });
      let flights = 0, wasUp = false;
      for (let k = 0; k < hz * 150 && car.lap < 2; k++) {
        const ramp = t.scenery.rampAt(car.x, car.z) > 0;
        stepCar(car, bot.input(car, 1 / hz, (k * 1000) / hz), 1 / hz, t, (k * 1000) / hz);
        const up = car.air > 0;
        if (up && !wasUp) {
          assert.ok(ramp, `took off ${car.air.toFixed(2)} m without a ramp at ${car.x.toFixed(0)}, ${car.z.toFixed(0)} (${hz} Hz)`);
          flights++;
        }
        wasUp = up;
      }
      assert.equal(car.lap, 2, "finished two laps");
      assert.ok(flights <= t.scenery.ramps.length * 2 + 1, `${flights} flights over ${t.scenery.ramps.length} ramps in two laps`);
    }
  });

  test(`${name}: what the car drives on is smooth and is the drawn road`, () => {
    const t = new TrackRuntime(getTrack(id)), P = t.samples, n = P.length, S = t.scenery;
    for (const lane of [-0.6, 0, 0.6].map((k) => k * t.def.halfWidth))
      for (let i = 0; i < n; i++) {
        const a = P[i], b = P[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
        let last = NaN;
        for (let d = 0; d <= len; d += 0.25) {
          const y = S.heightAt(a[0] + ux * d - uz * lane, a[1] + uz * d + ux * lane);
          if (d > 0) assert.ok(Math.abs(y - last) < 0.25 * 0.4, `step of ${(y - last).toFixed(3)} m at sample ${i}, lane ${lane.toFixed(1)}`);
          last = y;
          if (lane === 0) {
            const drawn = S.ys[i] + (S.ys[(i + 1) % n] - S.ys[i]) * (d / len);
            assert.ok(Math.abs(y - drawn) < 0.05, `road drawn at ${drawn.toFixed(2)}, driven at ${y.toFixed(2)}`);
          }
        }
        const kink = S.ys[(i + 1) % n] - 2 * S.ys[i] + S.ys[(i - 1 + n) % n];
        assert.ok(Math.abs(kink) / len < 0.06, `slope changes by ${(kink / len).toFixed(3)} at sample ${i}`);
      }
  });
}
