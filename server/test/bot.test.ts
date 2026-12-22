import { test } from "node:test";
import assert from "node:assert";
import { TRACKS, getTrack } from "@racer/shared";
import { TrackRuntime } from "@racer/shared";
import { makeCar, stepCar, EMPTY_INPUT, isRaceFinished } from "@racer/shared";
import { collideCar } from "@racer/shared";
import { Room } from "@racer/shared";
import { BotDriver, BOT_NAMES } from "@racer/shared";

// ============================================================
// STEER SIGN PROBE
// Verifies steering sign convention with an empirical simulation.
// Positive steer should yaw heading toward negative radians (right turn).
// ============================================================

test("steer sign probe: positive steer → heading decreases (right)", () => {
  const track = new TrackRuntime(TRACKS[0]);
  const [x, z, h] = track.gridSlots()[0];
  // Heading ≈ 0 means +Z direction. Right turn = heading becomes negative.
  const car = makeCar(x, z, h);
  car.speed = 20;
  const h0 = car.heading;
  for (let i = 0; i < 30 * 2; i++) {
    stepCar(car, { ...EMPTY_INPUT, throttle: 1, steer: 1 }, 1 / 30, track, i * 33);
  }
  const delta = car.heading - h0;
  // The physics code has: yaw = -steerIn * P.steerRate * ... * reverse
  // With forward=(sin h, cos h) and right-handed Y-up world:
  //   steer=+1 produces NEGATIVE heading change (car turns right)
  assert.ok(delta < -0.01, `positive steer should decrease heading, delta=${delta}`);
});

test("steer sign probe: negative steer → heading increases (left)", () => {
  const track = new TrackRuntime(TRACKS[0]);
  const [x, z, h] = track.gridSlots()[0];
  const car = makeCar(x, z, h);
  car.speed = 20;
  const h0 = car.heading;
  for (let i = 0; i < 30 * 2; i++) {
    stepCar(car, { ...EMPTY_INPUT, throttle: 1, steer: -1 }, 1 / 30, track, i * 33);
  }
  const delta = car.heading - h0;
  assert.ok(delta > 0.01, `negative steer should increase heading, delta=${delta}`);
});

// ============================================================
// BOT LAP TESTS — one bot per track, 30 Hz with full collision
// ============================================================

for (const def of TRACKS) {
  test(`solo bot completes a lap on ${def.name} within 240s`, () => {
    const track = new TrackRuntime(def);
    const halfW = track.def.halfWidth;

    // Create a bot driver with high skill
    const bot = new BotDriver(track, { pace: 0.6 });

    const [sx, sz, sh] = track.gridSlots()[0];
    const car = makeCar(sx, sz, sh);
    const now0 = Date.now();

    let closestDist = 0;
    let outOfBoundsTicks = 0;
    const totalTicks = 30 * 240; // 240 seconds at 30 Hz

    for (let tick = 0; tick < totalTicks; tick++) {
      const nowMs = now0 + tick * (1000 / 30);
      const input = bot.input(car, 1 / 30, nowMs);
      stepCar(car, input, 1 / 30, track, nowMs);
      collideCar(car, track.collision);

      // Check distance to centerline
      const proj = track.project(car.x, car.z);
      if (proj.dist > halfW + 6) outOfBoundsTicks++;
      closestDist = Math.max(closestDist, proj.dist);
    }

    const lapTimeSec = car.lapTimes.length > 0 ? car.lapTimes[0] / 1000 : null;
    const lapStr = `(lap time ${lapTimeSec != null ? lapTimeSec.toFixed(1) + "s" : "N/A"})`;

    assert.ok(car.lap >= 1, `${def.name}: bot did not complete any lap after 240s ${lapStr}, laps=${car.lap}`);
    console.log(`[${def.name}] bot completed ${car.lap} lap(s), max dist from center=${closestDist.toFixed(1)}m`);

    // 95% of ticks within halfWidth + 6m
    const pctOutOfBounds = outOfBoundsTicks / totalTicks;
    assert.ok(pctOutOfBounds <= 0.05, `${def.name}: ${pctOutOfBounds * 100}% ticks outside road bounds`);
  });
}

// ============================================================
// 5-BOT ROOM TEST — simulate vsai with fake no-socket players
// ============================================================

test("5 bots in vsai room: all advance ≥ 1 lap within 120s", () => {
  // Create room without real sockets
  const track = new TrackRuntime(getTrack("sunset-ridge"));
  const room = new Room("BOTTEST", "sunset-ridge", "vsai");

  // Add 5 bots
  const drivers: BotDriver[] = [];
  for (let i = 0; i < 5; i++) {
    const name = BOT_NAMES[i % BOT_NAMES.length];
    const skill = 0.3 + i * 0.15;
    const drv = new BotDriver(track, { pace: skill });
    drivers.push(drv);
    // Manually create a player entry (no ws)
    const playerId = `b${i}`;
    room.addPlayer(playerId, name, null, true);
    room.players.get(playerId)!.botDriver = drv;
  }

  // Setup cars like startCountdown does
  const slots = track.gridSlots();
  for (let i = 0; i < room.players.size; i++) {
    const p = [...room.players.values()][i];
    const [x, z, h] = slots[i % slots.length];
    p.car = makeCar(x, z, h);
  }
  room.phase = "racing";
  room.raceStartedAt = Date.now();

  const simSeconds = 120;
  const totalTicks = 30 * simSeconds;

  for (let tick = 0; tick < totalTicks; tick++) {
    const nowMs = Date.now();
    room.update(1 / 30, nowMs);
  }

  // All bots must have advanced >= 1 lap
  const results: Array<{ name: string; laps: number }> = [];
  for (const p of room.players.values()) {
    if (!p.bot || !p.car) continue;
    results.push({ name: p.name, laps: p.car.lap });
  }

  console.log("[5-bot room] lap counts:", results.map(r => `${r.name}:${r.laps}`).join(", "));

  for (const r of results) {
    assert.ok(r.laps >= 1, `${r.name}: only ${r.laps} laps after 120s`);
  }

  // Verify positions are assigned (racePos should be set)
  for (const p of room.players.values()) {
    if (!p.bot || !p.car) continue;
    assert.ok(p.racePos >= 1 && p.racePos <= 5, `${p.name}: racePos=${p.racePos} out of range`);
  }
});

// ============================================================
// MODE TESTS
// ============================================================

test("vsai room lobby lists bots with bot:true", () => {
  const track = new TrackRuntime(getTrack("sunset-ridge"));
  const room = new Room("VSAILT", "sunset-ridge", "vsai");

  const drv = new BotDriver(track, { pace: 0.6 });
  room.addPlayer("b1", "BOT_ONE", null, true);
  const bp = room.players.get("b1")!;
  bp.botDriver = drv;

  const list = room.playerList();
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].bot, true);
  assert.strictEqual(list[0].name, "BOT_ONE");
});

test("solo mode creates a solo room", () => {
  const room = new Room("SOLO1", "sunset-ridge", "solo");
  assert.strictEqual(room.mode, "solo");
});

test("raceProgressOf: grid = 0, rises monotonically over a bot's race, finish = 1", () => {
  const room = new Room("PROGT", TRACKS[0].id, "solo");
  const p = room.addPlayer("p1", "Prog", null);
  room.startCountdown();
  (room as unknown as { phase: string }).phase = "racing";
  const car = p.car!;
  assert.ok(room.raceProgressOf(car) < 0.01, `grid progress ${room.raceProgressOf(car)}`);
  const driver = new BotDriver(room.track, { pace: 0.6 });
  let last = 0, drops = 0;
  for (let i = 0; i < 30 * 400 && !car.finished; i++) {
    const inp = driver.input(car, 1 / 30, i * (1000 / 30));
    stepCar(car, inp, 1 / 30, room.track, i * (1000 / 30));
    collideCar(car, room.track.collision);
    if (isRaceFinished(car, room.track.def.laps)) car.finished = true;
    const pr = room.raceProgressOf(car);
    if (pr < last - 0.002) drops++;
    last = Math.max(last, pr);
  }
  assert.ok(car.finished, "bot finished the race");
  assert.equal(room.raceProgressOf(car), 1);
  assert.ok(drops === 0, `progress dropped ${drops} times`);
});

test("finished car coasts straight to a stop (no freeze, no reverse, no turn)", () => {
  const room = new Room("COAST", TRACKS[0].id, "solo");
  const p = room.addPlayer("p1", "Coast", null);
  room.startCountdown();
  (room as unknown as { phase: string }).phase = "racing";
  const car = p.car!;
  car.finished = true;
  car.speed = 30;
  const x0 = car.x, z0 = car.z, h0 = car.heading;
  let minSpeed = Infinity;
  for (let i = 0; i < 30 * 12; i++) {
    p.lastInputAt = 0;
    room.update(1 / 30, 1_000_000 + i * 33);
    minSpeed = Math.min(minSpeed, car.speed);
  }
  const dist = Math.hypot(car.x - x0, car.z - z0);
  assert.ok(Math.abs(car.speed) < 0.7, `stopped (speed ${car.speed.toFixed(2)})`);
  assert.ok(minSpeed > -0.2, `never reversed (min speed ${minSpeed.toFixed(2)})`);
  assert.ok(Math.abs(car.heading - h0) < 0.05, `kept heading (delta ${(car.heading - h0).toFixed(3)})`);
  assert.ok(dist > 25 && dist < 110, `coasted ${dist.toFixed(1)} m`);
});
