import { test } from "node:test";
import assert from "node:assert/strict";
import { InputQueue, Room, packSnapshot, unpackSnapshot, type CarInput, type PackedSnapshot, type Pose, type ServerMsg } from "@racer/shared";
import { LocalPredictor, predictionTrack } from "../../client/src/game/predictor.js";
import { NetState } from "../../client/src/game/netstate.js";
/** B cruises, A rams it from behind. What does each driver see of their own car? */
function crash(oneWay: number, jitter: number, seed0: number, vb = 0, va = 36, direct = 0) {
  let seed = seed0; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const track = predictionTrack("sunset-ridge"), room = new Room("CR", "sunset-ridge", "multi"); let now = 0;
  const pages = ["A", "B"].map((id) => { room.addPlayer(id, id, null); const net = new NetState(); net.setLocalId(id); net.now = () => now; return { id, net, pred: new LocalPredictor(track), down: [] as any[], near: [] as any[], up: [] as any[], corr: [] as number[], hits: [] as any[], back: 0, prev: null as any, prevSpeed: 0, gapJump: 0, oth: null as any }; });
  const at = (q: any[]) => Math.max(now + oneWay + rnd() * jitter, q.length ? q[q.length - 1].at : 0);
  if (direct) for (const p of pages) p.pred.onContact = (id, x, z) => pages.find((q) => q.id === id)!.near.push({ at: now + direct * 1.3, hit: [p.id, x, z] });
  room.broadcast = (m: ServerMsg) => { if (m.t === "snapshot") { const d = JSON.stringify(packSnapshot(m)); for (const p of pages) p.down.push({ at: at(p.down), d }); } };
  room.startCountdown(-3001); { const P = track.samples, n = P.length; for (const [id, k] of [["A", n - 24], ["B", n - 4]] as const) { const c = room.players.get(id)!.car!; c.x = P[k][0]; c.z = P[k][1]; c.heading = Math.atan2(P[k + 1 === n ? 0 : k + 1][0] - P[k][0], P[k + 1 === n ? 0 : k + 1][1] - P[k][1]); } }
  let tick = 0; const rej: Record<string, number> = {}; const orig = (room as any).adoptPose.bind(room); (room as any).adoptPose = (p: any, car: any, pose: any) => { orig(p, car, pose); if (Math.hypot(car.x - pose[0], car.z - pose[1]) > 0.02 || Math.abs(car.speed - pose[3]) > 0.1) rej[p.id] = (rej[p.id] ?? 0) + 1; };
  for (; now < 14000; now += 1000 / 60) {
    for (const p of pages) while (p.up.length && p.up[0].at <= now) { const m = p.up.shift(); (room.players.get(p.id)!.steps ??= new InputQueue()).push(m.seq, m.input, m.pose); }
    while (tick * (1000 / 30) <= now) { room.update(1 / 30, tick * (1000 / 30)); tick++; }
    for (const p of pages) {
      while (p.down.length && p.down[0].at <= now) { const m = unpackSnapshot(JSON.parse(p.down.shift().d) as PackedSnapshot); p.net.push(m); const q = p.pred as any, c0 = [q.corrX, q.corrZ]; p.pred.reconcile(m.cars.find((c) => c.id === p.id)!, now, m.cars.filter((c) => c.id !== p.id).map((c) => ({ ...c, yawRate: p.net.yawRate(c.id) }))); const d = Math.hypot(q.corrX - c0[0], q.corrZ - c0[1]); if (d > 0.15) p.corr.push(+d.toFixed(2)); }
      while (p.near.length && p.near.sort((a: any, b: any) => a.at - b.at)[0].at <= now) { const m = p.near.shift(); if (m.hit) { p.pred.shove(m.hit[0], m.hit[1], m.hit[2], now); p.hits.push([Math.round(now), +Math.hypot(m.hit[1], m.hit[2]).toFixed(1), "told"]); } else p.net.pushDirect(m.id, m.car, direct * 2); }
      let cars = p.net.sample(now); if (!cars || !p.pred.active) continue; const spot = { x: 0, z: 0, heading: 0, speed: 0 }; p.pred.applyTo(spot, 0); cars = p.net.leadNearby(cars, spot, p.pred.leadSec, 1 / 60);
      const me = (p.pred as any).car, o = cars.find((c) => c.id !== p.id)!; const P = track.samples; const i = track.nearest(me.x, me.z), t = P[(i + 4) % P.length]; let a = Math.atan2(t[0] - me.x, t[1] - me.z) - me.heading; a = Math.atan2(Math.sin(a), Math.cos(a));
      const want = p.id === "B" ? vb : va; const input: CarInput = { steer: Math.max(-1, Math.min(1, -a * 2.5)), throttle: me.speed < want ? 1 : 0, brake: 0, handbrake: false, nitro: false };
      const v0 = me.speed; p.pred.update(1 / 60, input, (seq, inp, pose) => { p.up.push({ at: at(p.up), seq, input: inp, pose }); if (direct) for (const q of pages) if (q !== p) q.near.push({ at: now + direct + rnd() * direct * 0.3, id: p.id, car: { sim: p.pred.simMs, pose, lap: 0, boosting: false } }); }, now, cars.filter((c) => c.id !== p.id));
      const v1 = (p.pred as any).car.speed; if (Math.abs(v1 - v0) > 1.5) p.hits.push([Math.round(now), +(v1 - v0).toFixed(1)]);
      const d = { x: 0, z: 0, heading: 0, speed: 0 }; p.pred.applyTo(d, 1 / 60); if (p.prev) { const f = (d.x - p.prev.x) * Math.sin(d.heading) + (d.z - p.prev.z) * Math.cos(d.heading); const lost = Math.max(0, Math.min(p.prevSpeed, d.speed) / 60 - f); if (lost > 0.05) p.back += lost; } p.prev = d; p.prevSpeed = d.speed;
      if (p.oth) { const j = Math.hypot(o.x - p.oth.x, o.z - p.oth.z) - Math.abs(o.speed) / 60; if (j > 0.3) p.gapJump++; } p.oth = o;
    }
  }
  return pages.map((p) => ({ driver: p.id, hits: p.hits, corrections: p.corr.length, max: Math.max(0, ...p.corr), heldBack: +p.back.toFixed(2), otherJumps: p.gapJump, refused: rej[p.id] ?? 0 }));
}

for (const [w, j, d] of [[90, 40, 0], [150, 60, 0], [150, 60, 15], [150, 60, 50]])
  test(`ramming another player: server ${w} ms away, ${d ? `direct link ${d} ms` : "no direct link"}`, () => {
    for (const vb of [0, 13]) for (const seed of [3, 5, 9]) {
      const [a, b] = crash(w, j, seed, vb, 36, d);
      const gain = b.hits.filter((h: any[]) => h[0] < a.hits[0][0] + 700).reduce((s: number, h: any[]) => s + h[1], 0);
      assert.ok(a.hits.length && a.hits[0][1] < -5, "the rammer is slowed");
      assert.ok(gain > 5, `the car in front is pushed: ${gain}`);
      for (const p of [a, b]) {
        assert.equal(p.refused, 0, "the server took a push back");
        assert.equal(p.corrections, 0, `${p.driver} was pulled back up to ${p.max} m`);
      }
    }
  });
