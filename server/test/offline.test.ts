import { test } from "node:test";
import assert from "node:assert/strict";
import { Room, packSnapshot, unpackSnapshot, type Peer, type ServerMsg } from "@racer/shared";

const ws: Peer = { OPEN: 1, readyState: 1, send() {} };

/** Three people racing, a ahead of b ahead of c. */
function race() {
  const room = new Room("OFFLN", "sunset-ridge", "multi");
  for (const id of ["a", "b", "c"]) room.addPlayer(id, id.toUpperCase(), ws);
  let snap: Extract<ServerMsg, { t: "snapshot" }> | null = null;
  let results: Extract<ServerMsg, { t: "results" }> | null = null;
  room.broadcast = (m) => {
    if (m.t === "snapshot") snap = unpackSnapshot(packSnapshot(m));
    if (m.t === "results") results = m;
  };
  room.startCountdown(0);
  let now = 0;
  const run = (ms: number) => { for (const end = now + ms; now < end; ) room.update(1 / 30, (now += 1000 / 30)); };
  run(3100);
  const car = (id: string) => room.players.get(id)!.car!;
  const place = (id: string, lap: number, sample: number) => {
    const [x, z] = room.track.samples[sample];
    Object.assign(car(id), { lap, cp: 3, x, z, speed: 0 });
  };
  place("a", 2, 60);
  place("b", 1, 55);
  place("c", 1, 50);
  run(40);
  const order = () => [...snap!.cars].sort((p, q) => p.pos - q.pos).map((c) => c.id + (c.offline ? "*" : "")).join(" ");
  return { room, run, car, order, results: () => results };
}

test("leaving mid-race: offline, last, frozen, and still in the results", () => {
  const { room, run, car, order, results } = race();
  assert.equal(order(), "a b c");
  room.leave("a");
  run(40);
  assert.equal(order(), "b c a*");
  const at = { ...car("a") };
  run(5000);
  assert.deepEqual([car("a").x, car("a").z, car("a").lap, car("a").cp], [at.x, at.z, at.lap, at.cp]);
  assert.deepEqual([...room.players.values()].filter((p) => p.host).map((p) => p.id), ["b"], "the host role moves on");
  for (const id of ["b", "c"]) car(id).lap = 3;
  run(40);
  assert.equal(room.phase, "finished", "nobody waits for someone who left");
  const rows = results()!.standings;
  assert.deepEqual(rows.map((s) => s.finished), [true, true, false]);
  assert.deepEqual([rows[2].playerId, rows[2].offline], ["a", true]);
  room.backToLobby();
  assert.deepEqual([...room.players.keys()], ["b", "c"], "gone from the next race");
});

test("refreshing mid-race: a blip costs nothing, a longer one is offline until they are back", () => {
  const { room, run, car, order } = race();
  room.disconnect("a");
  run(1500);
  assert.equal(order(), "a b c");
  room.reconnect("a", ws);
  run(3000);
  assert.equal(order(), "a b c");
  room.disconnect("a");
  run(4000);
  assert.equal(order(), "b c a*");
  const { x, z } = car("a");
  room.reconnect("a", ws);
  run(40);
  assert.equal(order(), "a b c", "own progress, own place");
  assert.ok(Math.hypot(car("a").x - x, car("a").z - z) < 1, "from where they left");
});

test("the race waits for someone refreshing, and a player who left may come back", () => {
  const { room, run, car } = race();
  room.disconnect("a");
  for (const id of ["b", "c"]) car(id).lap = 3;
  run(5000);
  assert.equal(room.phase, "racing", "a may only be reloading");
  room.leave("a"); // the server gives up waiting after 15 s
  run(40);
  assert.equal(room.phase as string, "finished");

  const two = race();
  two.room.leave("a");
  two.run(3000);
  two.room.reconnect("a", ws);
  two.run(40);
  assert.equal(two.order(), "a b c");
});

test("a parked car is not an obstacle; a finisher who leaves keeps the place", () => {
  const { room, run, car, order } = race();
  room.leave("a");
  Object.assign(car("b"), { x: car("a").x, z: car("a").z, speed: 0, lateral: 0 });
  const before = { x: car("b").x, z: car("b").z };
  run(100);
  assert.ok(Math.hypot(car("b").x - before.x, car("b").z - before.z) < 0.05, "pushed by a parked car");
  car("c").lap = 3;
  run(40);
  room.leave("c");
  run(40);
  assert.equal(order().split(" ")[0], "c");
});

test("everybody gone: the race ends instead of running forever", () => {
  const { room, run } = race();
  for (const id of ["a", "b", "c"]) room.leave(id);
  run(100);
  assert.equal(room.phase, "finished");
});
