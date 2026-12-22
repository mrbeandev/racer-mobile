import { test } from "node:test";
import assert from "node:assert/strict";
import { BotDriver, InputQueue, Room, packSnapshot, unpackSnapshot, type CarInput, type PackedSnapshot, type Pose, type ServerMsg } from "@racer/shared";
import { LocalPredictor, predictionTrack } from "../../client/src/game/predictor.js";
import { NetState, type RenderCar } from "../../client/src/game/netstate.js";

/** Six pages racing in a pack through ordered links with jitter, link stalls and server stalls. */
function race(seconds: number) {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const track = predictionTrack("sunset-ridge");
  const room = new Room("SIX", "sunset-ridge", "multi");
  const N = 6;
  let now = 0;
  const pages = Array.from({ length: N }, (_, i) => {
    const id = `p${i}`;
    room.addPlayer(id, id, null);
    const net = new NetState();
    net.setLocalId(id);
    net.now = () => now;
    return {
      id, net, pred: new LocalPredictor(track), bot: new BotDriver(track, { pace: 0.45 + i * 0.03 }), rtt: 40 + i * 15,
      down: [] as { at: number; data: string }[], up: [] as { at: number; seq: number; input: CarInput; pose: Pose }[],
      seen: new Map<string, RenderCar>(), corrections: [] as number[], jumps: 0, frames: 0, prevCorr: 0,
    };
  });
  const at = (q: { at: number }[], base: number, k: number) => {
    let t = now + base + rnd() * 50;
    const phase = (now + k * 700) % 4000;
    if (phase < 300) t += 300 - phase;
    return Math.max(t, q.length ? q[q.length - 1].at : 0);
  };
  let bytes = 0;
  room.broadcast = (m: ServerMsg) => {
    if (m.t !== "snapshot") return;
    const data = JSON.stringify(packSnapshot(m));
    bytes += data.length;
    pages.forEach((p, k) => p.down.push({ at: at(p.down, p.rtt, k), data }));
  };
  room.startCountdown(-3001);
  let tick = 0;
  for (; now < seconds * 1000; now += 1000 / 60) {
    pages.forEach((p, k) => {
      while (p.up.length && p.up[0].at <= now) {
        const m = p.up.shift()!;
        (room.players.get(p.id)!.steps ??= new InputQueue()).push(m.seq, m.input, m.pose);
      }
    });
    // the host freezes for 250 ms every 5 s, then catches up in one go
    if (now % 5000 > 250) {
      const due = Math.floor(now / (1000 / 30));
      while (tick <= due) { room.update(1 / 30, tick * (1000 / 30), tick === due); tick++; }
    }
    pages.forEach((p, k) => {
      while (p.down.length && p.down[0].at <= now) {
        const m = unpackSnapshot(JSON.parse(p.down.shift()!.data) as PackedSnapshot);
        p.net.push(m);
        const before = p.pred as unknown as { corrX: number; corrZ: number };
        const c0 = [before.corrX, before.corrZ];
        p.pred.reconcile(m.cars.find((c) => c.id === p.id)!, now, m.cars.filter((c) => c.id !== p.id).map((c) => ({ ...c, yawRate: p.net.yawRate(c.id) })));
        const d = Math.hypot(before.corrX - c0[0], before.corrZ - c0[1]);
        if (d > 0.15) p.corrections.push(+d.toFixed(2));
      }
      let cars = p.net.sample(now);
      if (!cars || !p.pred.active) return;
      const me = { x: 0, z: 0, heading: 0, speed: 0 };
      p.pred.applyTo(me, 0);
      cars = p.net.leadNearby(cars, me, p.pred.leadSec, 1 / 60);
      const car = (p.pred as unknown as { car: Parameters<BotDriver["input"]>[0] }).car;
      const others = cars.filter((c) => c.id !== p.id);
      p.pred.update(1 / 60, p.bot.input(car, 1 / 60, now, others as never), (seq, input, pose) => p.up.push({ at: at(p.up, p.rtt, k), seq, input, pose }), now, others);
      for (const c of others) {
        const o = p.seen.get(c.id);
        if (o && now > 3000) {
          p.frames++;
          if (Math.hypot(c.x - o.x, c.z - o.z) > Math.abs(c.speed) / 60 + 0.6) p.jumps++;
        }
        p.seen.set(c.id, c);
      }
    });
  }
  return { pages, kbps: bytes / seconds / 1000, laps: [...room.players.values()].map((p) => p.car!.lap) };
}

test("six players in a pack over a bad network: no corrections, opponents move evenly", () => {
  const { pages, kbps, laps } = race(50);
  for (const p of pages) console.log(p.id, "corrections", p.corrections.length, "max", Math.max(0, ...p.corrections), "opponent jumps", p.jumps, "of", p.frames);
  console.log("snapshots", kbps.toFixed(1), "kB/s per player, laps", laps.join());
  const n = pages.reduce((a, p) => a + p.corrections.length, 0);
  assert.ok(n <= 12, `${n} corrections`);
  for (const p of pages) assert.ok(p.jumps < p.frames * 0.005, `${p.id}: ${p.jumps}/${p.frames} jumps`);
  assert.ok(kbps < 17 && laps.every((l) => l >= 1));
});
