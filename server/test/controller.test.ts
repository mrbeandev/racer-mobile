import { test } from "node:test";
import assert from "node:assert/strict";
import { BOT_LEVELS, PROCEDURAL_TRACKS, Room, TRACKS, botPace, type Peer, type ServerMsg } from "@racer/shared";
import { Pairing } from "../src/pairing.js";
import { tiltAngle, tiltSteer } from "../../client/src/tilt.js";

class Fake implements Peer {
  readonly OPEN = 1;
  readyState = 1;
  got: ServerMsg[] = [];
  send(d: string) { this.got.push(JSON.parse(d) as ServerMsg); }
  last(t: string) { return this.got.filter((m) => m.t === t).at(-1) as any; }
}
const input = (n: number, steer: number) => ({ t: "ctl_input", n, steer, analog: false, throttle: 1, brake: 0, handbrake: false, nitro: false, reset: false }) as const;

test("pairing: steering and gas together reach the game page", () => {
  const p = new Pairing(), host = new Fake(), phone = new Fake();
  p.handle(host, { t: "pair" });
  p.handle(phone, { t: "ctl_join", code: host.last("pairCode").code.toLowerCase() });
  assert.equal(host.last("ctlStatus").connected, true);
  p.handle(phone, input(1, -1));
  assert.deepEqual([host.last("ctl_input").steer, host.last("ctl_input").throttle], [-1, 1]);
});

test("pairing: phone and game page can each drop and come back on the same code", () => {
  const p = new Pairing(), host = new Fake(), phone = new Fake();
  p.handle(host, { t: "pair" });
  const { code, key } = host.last("pairCode");
  p.handle(phone, { t: "ctl_join", code });
  p.close(phone);
  assert.equal(host.last("ctlStatus").connected, false);
  const phone2 = new Fake();
  p.handle(phone2, { t: "ctl_join", code });
  assert.equal(host.last("ctlStatus").connected, true);
  p.close(host);
  const host2 = new Fake();
  p.handle(host2, { t: "pair", code, key });
  assert.equal(host2.last("pairCode").code, code);
  assert.equal(host2.last("ctlStatus").connected, true);
  p.handle(phone2, input(5, 1));
  assert.equal(host2.last("ctl_input").steer, 1);
  const thief = new Fake();
  p.handle(thief, { t: "pair", code, key: "wrong" });
  assert.notEqual(thief.last("pairCode").code, code);
});

/** Browser beta/gamma for a phone whose screen is rotated, pitched back and rolled `deg` to the right. */
function reading(screenAngle: number, pitch: number, deg: number): [number, number] {
  const r = Math.PI / 180, s = Math.sin(deg * r), c = Math.cos(deg * r);
  // world-up in screen axes (x right, y up, z out of the screen), then in device axes
  const sx = -s, sy = c * Math.sin(pitch * r), sz = c * Math.cos(pitch * r), a = screenAngle * r;
  const x = sx * Math.cos(a) + sy * Math.sin(a), y = -sx * Math.sin(a) + sy * Math.cos(a);
  let beta = Math.asin(y), gamma = Math.atan2(-x, sz);
  if (Math.abs(gamma) > Math.PI / 2) { beta = Math.PI - beta; gamma = Math.atan2(x, -sz); } // the browser's ranges
  return [beta / r, gamma / r];
}

test("tilt: right is right in every way of holding the phone", () => {
  for (const angle of [0, 90, 270])
    for (const pitch of [0, 30, 60, 85, 95])
      for (const roll of [-25, -10, 0, 10, 25]) {
        const got = tiltAngle(...reading(angle, pitch, roll), angle);
        assert.ok(Math.abs(got - roll) < 0.01, `screen ${angle} pitch ${pitch} roll ${roll}: ${got}`);
      }
  assert.ok(tiltSteer(1) === 0 && tiltSteer(30) === 1 && tiltSteer(-30) === -1 && tiltSteer(12) > 0.15);
});

for (const t of [...TRACKS, ...PROCEDURAL_TRACKS])
  test(`full 6-bot race on ${t.name}: everyone finishes, nobody overlaps, harder is faster`, () => {
    const mean = BOT_LEVELS.map((_, level) => {
      const room = new Room("R", t.id, "vsai");
      for (let i = 0; i < 6; i++) room.addBot(`B${i}`, botPace(level, i / 5));
      room.startCountdown(0);
      let deep = 0;
      for (let i = 0; i < 60 * 200 && room.phase !== "finished"; i++) {
        room.update(1 / 60, i * (1000 / 60));
        const cars = [...room.players.values()].map((p) => p.car!);
        for (let a = 0; a < cars.length; a++) for (let b = a + 1; b < cars.length; b++)
          if (Math.abs(cars[a].air - cars[b].air) < 1.2 && Math.hypot(cars[a].x - cars[b].x, cars[a].z - cars[b].z) < 1.5) deep++;
      }
      assert.equal(room.phase, "finished", `level ${level}`);
      assert.equal(deep, 0, "cars inside each other");
      const times = [...room.players.values()].map((p) => p.car!.finishTimeMs!);
      return times.reduce((a, b) => a + b) / times.length;
    });
    console.log(t.name, mean.map((m) => (m / 1000).toFixed(1) + "s").join(" "));
    assert.ok(mean[0] > mean[1] * 1.03 && mean[1] > mean[2] * 1.02, mean.join());
  });

test("results are ordered by finish time, not by where the cars roll to afterwards", () => {
  const room = new Room("ORDER", "sunset-ridge", "vsai");
  for (let i = 0; i < 6; i++) room.addBot(`B${i}`, botPace(1, 0.5 + i * 0.01));
  let got: Extract<ServerMsg, { t: "results" }> | null = null;
  room.broadcast = (m) => { if (m.t === "results") got = m; };
  room.startCountdown(0);
  for (let i = 0; i < 60 * 200 && !got; i++) room.update(1 / 60, i * (1000 / 60));
  const times = got!.standings.map((s) => s.totalTimeMs);
  assert.equal(times.length, 6);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});
