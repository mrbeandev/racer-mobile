import { test } from "node:test";
import assert from "node:assert/strict";
import { round2, type CarInput, type CarSnapshot, type Pose, type Step, packSnapshot, unpackSnapshot, makeCar, type ServerMsg } from "@racer/shared";
import { Room } from "@racer/shared";
import { InputQueue } from "@racer/shared";
import { LocalPredictor, predictionTrack } from "../../client/src/game/predictor.js";

const IN: CarInput = { steer: 0, throttle: 1, brake: 0, handbrake: false, nitro: false };

/** Drive one car for `ms` over an ordered link with random jitter + stalls; returns correction sizes. */
function drive(ms: number, baseMs: number, jitterMs: number, stallEveryMs: number, stallMs: number) {
  const room = new Room("TEST1", "sunset-ridge", "solo");
  const player = room.addPlayer("me", "Me", null);
  // grid placement without the real-time countdown
  (room as unknown as { placeCars(): void }).placeCars();
  room.phase = "racing";
  const toClient: { at: number; car: CarSnapshot }[] = [];
  const toServer: { at: number; seq: number; input: CarInput; pose?: Pose }[] = [];
  let now = 0;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const link = (q: { at: number }[]) => {
    let at = now + baseMs + rnd() * jitterMs;
    if (now % stallEveryMs < stallMs) at += stallMs - (now % stallEveryMs);
    return Math.max(at, q.length ? q[q.length - 1].at : 0); // TCP keeps order
  };
  room.broadcast = (m: ServerMsg) => {
    if (m.t === "snapshot") toClient.push({ at: link(toClient), car: m.cars[0] });
  };
  const p = new LocalPredictor(predictionTrack("sunset-ridge"));
  const errs: number[] = [];
  let nextTick = 0;
  let steer = 0;
  for (now = 0; now < ms; now += 1000 / 60) {
    while (toServer.length && toServer[0].at <= now) {
      const m = toServer.shift()!;
      (player.steps ??= new InputQueue()).push(m.seq, m.input, m.pose);
    }
    while (nextTick <= now) {
      room.update(1 / 30, nextTick);
      nextTick += 1000 / 30;
    }
    while (toClient.length && toClient[0].at <= now) {
      const before = { x: 0, z: 0, heading: 0, speed: 0 };
      const after = { ...before };
      const was = p.active;
      p.applyTo(before, 0);
      const c0 = p as unknown as { corrX: number; corrZ: number };
      const [cx, cz] = [c0.corrX, c0.corrZ];
      p.reconcile(toClient.shift()!.car, now);
      p.applyTo(after, 0);
      if (was) {
        errs.push(Math.hypot(c0.corrX - cx, c0.corrZ - cz));
        // whatever the correction, the drawn car must not jump
        assert.ok(Math.hypot(after.x - before.x, after.z - before.z) < 0.02, "rendered pose jumped");
      }
    }
    steer = Math.sin(now / 400);
    p.update(1 / 60, { ...IN, steer: round2(steer) }, (seq, input, pose) => toServer.push({ at: link(toServer), seq, input: { ...input }, pose }), now);
  }
  return { errs, speed: player.car!.speed };
}

test("prediction matches the server under jitter and stalls", () => {
  const { errs } = drive(20_000, 90, 60, 3000, 400);
  assert.ok(errs.length > 300);
  const big = errs.filter((e) => e > 0.15).length;
  assert.ok(big <= errs.length * 0.01, `${big} of ${errs.length} corrections over 15 cm, max ${Math.max(...errs)}`);
});

test("prediction survives 750 ms stalls like production's worst", () => {
  const { errs } = drive(20_000, 90, 60, 4000, 750);
  const big = errs.filter((e) => e > 0.15).length;
  assert.ok(big <= errs.length * 0.01, `${big} of ${errs.length} corrections over 15 cm, max ${Math.max(...errs)}`);
});

test("InputQueue: a stall longer than the allowance leaves no lasting input delay", () => {
  const q = new InputQueue();
  let seq = 0;
  for (let t = 0; t < 30; t++) { q.push(++seq, IN); q.take(); }
  for (let t = 0; t < 60; t++) q.take();
  for (let k = 0; k < 60; k++) q.push(++seq, IN);
  for (let t = 0; t < 130; t++) { q.push(++seq, IN); q.take(); }
  assert.ok(seq - q.ack <= 5, `${seq - q.ack} inputs behind`);
});

test("InputQueue: flooding can't run more than one step per tick on average", () => {
  const q = new InputQueue();
  let seq = 0;
  let steps = 0;
  for (let t = 0; t < 300; t++) {
    for (let k = 0; k < 5; k++) q.push(++seq, IN);
    steps += q.take().length;
  }
  assert.ok(steps <= 300 + 60, `${steps} steps in 300 ticks`);
});

test("reconcile: following a car at speed causes no ghost contact", () => {
  const track = predictionTrack("sunset-ridge");
  const [x, z, heading] = track.gridSlots()[0];
  const snap = (ack: number): CarSnapshot => ({ id: "me", x, z, heading, speed: 30, lateral: 0, air: 0, vy: 0, lap: 0, cp: 1, pos: 2, nitro: 1, boosting: false, gapMs: 0, sim: 0, ack });
  const run = (withCar: boolean) => {
    const p = new LocalPredictor(track);
    p.reconcile(snap(0));
    for (let i = 0; i < 8; i++) p.update(1 / 30, IN, () => {});
    const ahead = { x: x + Math.sin(heading) * 6, z: z + Math.cos(heading) * 6, heading, speed: 32, yawRate: 0 };
    p.reconcile(snap(0), 0, withCar ? [ahead] : []);
    const out = { x: 0, z: 0, heading: 0, speed: 0 };
    p.applyTo(out, 0);
    return out.speed;
  };
  assert.equal(run(true), run(false));
});

test("predictor: step numbers keep rising across a reconnect", () => {
  const p = new LocalPredictor(predictionTrack("sunset-ridge"));
  const c: CarSnapshot = { id: "me", x: 0, z: 0, heading: 0, speed: 0, lateral: 0, air: 0, vy: 0, lap: 0, cp: 1, pos: 1, nitro: 1, boosting: false, gapMs: 0, sim: 0, ack: 0 };
  const seqs: number[] = [];
  for (let k = 0; k < 2; k++) {
    p.reset();
    p.reconcile(c);
    for (let i = 0; i < 5; i++) p.update(1 / 30, IN, (s) => seqs.push(s));
  }
  assert.ok(seqs.length >= 8 && seqs.every((v, i) => i === 0 || v > seqs[i - 1]));
});

test("InputQueue: silent client coasts", () => {
  const q = new InputQueue();
  q.push(1, IN);
  for (let i = 0; i < 5; i++) q.take();
  let last: Step[] = [];
  for (let i = 0; i < 50; i++) last = q.take();
  assert.equal(last.length, 1);
  assert.equal(last[0].input.throttle, 0);
  assert.equal(q.ack, 1);
});

test("rematch: same room and drivers race again from the grid", () => {
  const room = new Room("TEST2", "sunset-ridge", "multi");
  const a = room.addPlayer("a", "A", null);
  room.addPlayer("b", "B", null);
  let now = 1_000_000;
  const run = (ms: number) => { for (const end = now + ms; now < end; ) room.update(1 / 30, (now += 1000 / 30)); };
  room.rematch(now);
  assert.equal(room.phase, "lobby", "ignored before a race has finished");
  room.startCountdown(now);
  run(2900);
  assert.equal(room.phase, "countdown");
  run(200);
  assert.equal(room.phase as string, "racing");
  for (const p of room.players.values()) p.car!.lap = 3;
  run(40);
  assert.equal(room.phase as string, "finished");
  room.rematch(now);
  assert.equal(room.phase as string, "countdown");
  assert.equal(a.car!.lap, 0);
  run(3200);
  assert.equal(room.phase as string, "racing", "a stale end time must not finish the new race");
});

test("snapshot packing keeps every field", () => {
  const room = new Room("PACK1", "sunset-ridge", "multi");
  for (let i = 0; i < 6; i++) room.addPlayer(`p${i}`, `P${i}`, null);
  assert.ok(room.isFull, "six people fill a room");
  let snap: ServerMsg | undefined;
  room.broadcast = (m) => { if (m.t === "snapshot") snap = m; };
  room.startCountdown(0);
  room.update(1 / 30, 10);
  const m = snap as Extract<ServerMsg, { t: "snapshot" }>;
  const wire = JSON.stringify(packSnapshot(m));
  assert.deepEqual(JSON.parse(JSON.stringify(unpackSnapshot(JSON.parse(wire)))), JSON.parse(JSON.stringify({ ...m, serverTime: 10 })));
  assert.ok(wire.length < JSON.stringify(m).length * 0.5, `${wire.length} bytes`);
});

test("server keeps its own result when a client claims an impossible pose", () => {
  const room = new Room("CHEAT", "sunset-ridge", "multi");
  const a = room.addPlayer("a", "A", null);
  const b = room.addPlayer("b", "B", null);
  room.startCountdown(0);
  room.phase = "racing";
  const start = { x: a.car!.x, z: a.car!.z };
  b.car = makeCar(start.x + 500, start.z, 0);
  const q = (a.steps = new InputQueue());
  b.steps = new InputQueue();
  for (let i = 1; i <= 30; i++) {
    q.push(i, { ...IN, throttle: 0 }, [start.x + i, start.z, 0, 60, 0, 0, 0]); // alone: teleport + speed
    room.update(1 / 30, i * 33);
  }
  assert.ok(Math.hypot(a.car!.x - start.x, a.car!.z - start.z) < 0.5 && a.car!.speed < 1);
  b.car = makeCar(a.car!.x + 3, a.car!.z, 0); // next to a slow car: still no free speed
  q.push(31, { ...IN, throttle: 0 }, [a.car!.x + 0.2, a.car!.z, a.car!.heading, 60, 0, 0, 0]);
  room.update(1 / 30, 1100);
  assert.ok(a.car!.speed < 1);
});
