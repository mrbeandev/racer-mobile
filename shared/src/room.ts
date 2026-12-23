import { MAX_HUMANS, MAX_PLAYERS, MIN_HUMANS, round4, type Pose, type CarSnapshot, type GameMode, type RoomPhase, type ServerMsg } from "./protocol.js";
import { LIVERIES, liveryIndex } from "./liveries.js";
import { TRACKS, getTrack } from "./track.js";
import { PROCEDURAL_TRACKS } from "./trackgen.js";
import { TrackRuntime } from "./trackRuntime.js";
import { EMPTY_INPUT, isRaceFinished, makeCar, stepCar, type CarInput, type CarState } from "./physics.js";
import { collideCar, resolveCarPair } from "./collision.js";
import { BotDriver, BOT_NAMES, botPace } from "./bot.js";
import { InputQueue } from "./inputQueue.js";

// One race: lobby -> countdown -> racing -> finished. Runs on the server for
// online rooms and inside the page for solo / vs AI (client game/localGame.ts).
// All timing comes from the `nowMs` passed in, so a local race can be paused.

/** Where a player's messages go (a WebSocket on the server). */
export interface Peer {
  readonly readyState: number;
  readonly OPEN: number;
  send(data: string): void;
}

/** Brake input applied to cars that have finished (coast-down over ~4-5 s). */
export const FINISH_BRAKE = 0.3;

/** A dropped connection shorter than this costs nothing: the car just rolls on. */
const OFFLINE_AFTER_MS = 2000;

interface Player {
  id: string;
  name: string;
  ws: Peer | null;    // null for bots
  host: boolean;
  /** Pressed Ready in the waiting room. */
  ready: boolean;
  input: CarInput;
  car: CarState | null;
  racePos: number;
  /** Highest recent speed, m/s: a car that just hit someone is already slow again when the other player's push arrives. */
  peak: number;
  /** Simulated time since GO, ms (CarSnapshot.sim). */
  sim: number;
  lastInputAt: number;
  /** Step inputs from an online game page; null in a local race, which sets `input` directly. */
  steps: InputQueue | null;
  livery: number;            // livery index
  /** Connection lost for this long during the race, ms; null while connected. */
  lostMs: number | null;
  /** Not in the race right now: car parked and out of everyone's way, progress frozen, ranked last. */
  offline: boolean;
  /** Left, or away too long for anyone to wait. The seat still works until the race is over. */
  gone: boolean;
  bot: boolean;            // true for AI drivers
  botDriver?: BotDriver;   // attached when bot
}

/** Everything needed to continue a local race after a page refresh. */
export interface RoomSave {
  code: string;
  trackId: string;
  mode: GameMode;
  phase: RoomPhase;
  raceStartedAt: number;
  countdownStartedAt: number;
  endAt?: number;
  players: { id: string; name: string; host: boolean; livery: number; pace?: number; car: CarState | null }[];
}

export class Room {
  readonly code: string;
  readonly mode: GameMode;
  trackId: string;
  track: TrackRuntime;
  phase: RoomPhase = "lobby";
  players = new Map<string, Player>();
  tick = 0;
  raceStartedAt = 0;
  countdownStartedAt = 0;
  lastActivity = Date.now();
  /** Race ends at this time (ms) once all humans have finished. */
  private endAt: number | undefined;
  private gapEma = new Map<string, number>(); // smoothed gap (ms) per player id
  private lastLapSeen = new Map<string, number>();
  private _botIndex = 0;                     // index into BOT_NAMES for next bot
  /** Countdown number currently shown. */
  private shown = 3;

  constructor(code: string, trackId?: string, mode: GameMode = "multi") {
    this.code = code;
    this.trackId = getTrack(trackId ?? TRACKS[0].id).id;
    this.track = new TrackRuntime(getTrack(this.trackId));
    this.mode = mode;
  }

  get isFull() {
    const humanCount = [...this.players.values()].filter(p => !p.bot).length;
    return humanCount >= MAX_HUMANS || this._totalExceeds(MAX_PLAYERS);
  }

  /** Total players including bots exceed limit? */
  private _totalExceeds(limit: number): boolean {
    return this.players.size > limit;
  }

  send(playerId: string, msg: ServerMsg) {
    const p = this.players.get(playerId);
    if (p && p.ws && p.ws.readyState === p.ws.OPEN) p.ws.send(JSON.stringify(msg));
  }

  broadcast(msg: ServerMsg) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p.ws && p.ws.readyState === p.ws.OPEN) p.ws.send(s);
    }
  }

  addPlayer(id: string, name: string, ws: Peer | null, bot = false, livery = 0): Player {
    // first HUMAN hosts; bots never host (vsai rooms add bots before the human)
    const host = !bot && ![...this.players.values()].some((p) => p.host);
    const player: Player = {
      id,
      name: name.slice(0, 16) || "Racer",
      ws,
      host,
      ready: false,
      input: { ...EMPTY_INPUT },
      car: null,
      racePos: 1,
      peak: 0,
      sim: 0,
      lastInputAt: 0,
      steps: null,
      livery: livery,
      lostMs: null,
      offline: false,
      gone: false,
      bot,
    };
    this.players.set(id, player);
    if (!bot) this.spreadBotLiveries();
    this.lastActivity = Date.now();
    return player;
  }

  addBot(name: string, pace: number): Player {
    const p = this.addPlayer(this._nextId(), name, null, true);
    p.botDriver = new BotDriver(this.track, { pace });
    this.spreadBotLiveries();
    return p;
  }

  /** Bots take the colours no human picked. */
  private spreadBotLiveries(): void {
    const taken = new Set([...this.players.values()].filter((p) => !p.bot).map((p) => p.livery));
    const free = LIVERIES.map((_, i) => i).filter((i) => !taken.has(i));
    let k = 0;
    for (const p of this.players.values()) if (p.bot) p.livery = free[k++ % free.length];
  }

  private _nextId(): string {
    return `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }

  /** Add a bot from BOT_NAMES pool without duplicating names already in this room. */
  addBotFromPool(level = 1): Player | null {
    const usedNames = new Set([...this.players.values()].map(p => p.name));
    let chosen = -1;
    for (let i = 0; i < BOT_NAMES.length; i++) {
      const idx = (this._botIndex + i) % BOT_NAMES.length;
      if (!usedNames.has(BOT_NAMES[idx])) {
        chosen = idx;
        break;
      }
    }
    if (chosen === -1) return null; // all names exhausted
    const name = BOT_NAMES[chosen];
    this._botIndex = (chosen + 1) % BOT_NAMES.length;
    return this.addBot(name, botPace(level, Math.random()));
  }

  removePlayer(id: string) {
    this.players.delete(id);
    this.lastLapSeen.delete(id);
    this.lastActivity = Date.now();
    this.passHost();
    this.broadcastLobby();
    this.startIfReady(); // the one who left may have been the last not ready
  }

  /** The host is always someone who is still here. */
  private passHost() {
    const here = [...this.players.values()].filter((p) => !p.bot && !p.gone);
    if (here.length === 0 || here.some((p) => p.host)) return;
    for (const p of this.players.values()) p.host = p === here[0];
  }

  /** Connection lost, perhaps only a page refresh: the seat stays. */
  disconnect(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    p.ws = null;
    p.lastInputAt = 0;
    p.lostMs = 0;
    p.ready = false; // a race must not start without them
    this.broadcastLobby();
  }

  /**
   * Left on purpose, or did not come back in time. In the waiting room the seat
   * is freed. Once a race is on they stay in the standings, offline, and may
   * still come back until it is over.
   */
  leave(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    p.ws = null;
    if (this.phase === "lobby") return this.removePlayer(id);
    p.gone = true;
    this.park(p);
    this.lastActivity = Date.now();
    this.passHost();
    this.broadcastLobby();
  }

  /** Back in the same seat: the race goes on from where they left it. */
  reconnect(id: string, ws: Peer) {
    const p = this.players.get(id);
    if (!p) return;
    p.ws = ws;
    p.lostMs = null;
    p.offline = p.gone = false;
    p.lastInputAt = 0; // coast until the new page sends input
    p.input = { ...EMPTY_INPUT };
    p.steps = null;
    this.lastActivity = Date.now();
    this.passHost();
  }

  private park(p: Player) {
    p.offline = true;
    p.steps = null;
    if (p.car && !p.car.finished) p.car.speed = p.car.lateral = p.car.air = p.car.vy = 0;
  }

  /* ── waiting room (online) ─────────────────────────────── */

  setReady(id: string, on: boolean, nowMs = Date.now()) {
    const p = this.players.get(id);
    if (!p || this.phase !== "lobby" || p.ready === on) return;
    p.ready = on;
    this.lastActivity = Date.now();
    this.broadcastLobby();
    this.startIfReady(nowMs);
  }

  setCar(id: string, livery: unknown) {
    const p = this.players.get(id);
    if (!p || this.phase !== "lobby") return;
    p.livery = liveryIndex(livery);
    this.broadcastLobby();
  }

  /** Another map. Everybody has to press Ready again: they agreed to the old one. */
  setTrack(id: string, trackId: unknown) {
    if (!this.players.get(id)?.host || this.phase !== "lobby" || trackId === this.trackId) return;
    const def = [...TRACKS, ...PROCEDURAL_TRACKS].find((t) => t.id === trackId);
    if (!def) return;
    this.trackId = def.id;
    this.track = new TrackRuntime(getTrack(def.id));
    for (const p of this.players.values()) p.ready = false;
    this.lastActivity = Date.now();
    this.broadcastLobby();
  }

  private startIfReady(nowMs = Date.now()) {
    if (this.mode !== "multi" || this.phase !== "lobby") return;
    const all = [...this.players.values()];
    if (all.length >= MIN_HUMANS && all.every((p) => p.ready)) this.startCountdown(nowMs);
  }

  /** After a race: everybody back to the waiting room, nobody ready. */
  backToLobby() {
    if (this.phase !== "finished") return;
    this.phase = "lobby";
    this.lastActivity = Date.now();
    for (const p of [...this.players.values()]) {
      if (p.gone) {
        this.players.delete(p.id);
        this.lastLapSeen.delete(p.id);
        continue;
      }
      p.offline = false;
      p.ready = false;
      p.car = null;
      p.steps = null;
    }
    this.broadcastLobby();
  }

  playerList() {
    return [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      host: p.host,
      ready: p.ready,
      away: (this.mode === "multi" && !p.ws) || undefined,
      bot: p.bot,
      car: p.livery,
    }));
  }

  broadcastLobby() {
    const hostId = [...this.players.values()].find((p) => p.host)?.id ?? "";
    this.broadcast({ t: "lobby", players: this.playerList(), hostId, trackId: this.trackId, mode: this.mode, phase: this.phase });
  }

  startCountdown(nowMs = Date.now()) {
    if (this.phase !== "lobby" || this.players.size === 0) return;
    this.phase = "countdown";
    this.countdownStartedAt = nowMs;
    this.shown = 3;
    this.endAt = undefined;
    this.gapEma.clear();
    this.placeCars();
    this.assignPositions(); // grid order, shown during the countdown
    this.broadcast({ t: "countdown", seconds: 3 });
  }

  /** 3-2-1; at 0 the race starts on the same beat as the "0" message. */
  private runCountdown(nowMs: number) {
    const left = Math.max(0, 3 - Math.floor((nowMs - this.countdownStartedAt) / 1000));
    if (left >= this.shown) return;
    this.shown = left;
    if (left === 0) {
      this.raceStartedAt = nowMs;
      this.tick = 0;
      // lap 1 is timed from GO
      for (const p of this.players.values()) if (p.car) p.car.lastCpTimeMs = nowMs;
      this.phase = "racing";
    }
    this.broadcast({ t: "countdown", seconds: left });
  }

  /** Same room, same drivers, new race. */
  rematch(nowMs = Date.now()) {
    if (this.phase !== "finished") return;
    this.phase = "lobby";
    this.lastActivity = Date.now();
    this.startCountdown(nowMs);
  }

  private placeCars() {
    const slots = this.track.gridSlots();
    let i = 0;
    for (const p of this.players.values()) {
      const [x, z, h] = slots[i % slots.length];
      p.car = makeCar(x, z, h);
      p.sim = 0;
      p.peak = 0;
      p.steps = null; // step numbers restart with every race
      p.input = { ...EMPTY_INPUT };
      this.lastLapSeen.set(p.id, 0);
      i++;
    }
  }

  /** Countdown seconds as currently displayed (3,2,1,0), for a page that joins mid-countdown. */
  countdownRemainingSeconds(): number {
    return this.phase === "countdown" ? this.shown : 0;
  }

  /** Called every tick from the global loop. dt in seconds. */
  update(dt: number, nowMs: number, broadcast = true) {
    if (this.phase === "countdown") {
      this.runCountdown(nowMs);
      // cars sit on the grid: keep snapshots flowing so clients can show them
      // under the 3-2-1 (no physics until the race starts)
      if (broadcast) this.broadcastSnapshot(nowMs);
      return;
    }
    if (this.phase !== "racing" && this.phase !== "finished") return;

    const dtClamped = Math.min(dt, 0.1);

    for (const p of this.players.values()) {
      if (!p.car) continue;
      if (p.lostMs !== null && !p.offline && (p.lostMs += dtClamped * 1000) > OFFLINE_AFTER_MS) this.park(p);
      if (p.offline && !p.car.finished) continue;
      if (p.car.finished) {
        // past the line: coast to a stop in a straight line (no steering, gentle
        // brake; handbrake once stopped so the brake never turns into reverse)
        const moving = p.car.speed > 0.6;
        stepCar(p.car, { ...EMPTY_INPUT, brake: moving ? FINISH_BRAKE : 0, handbrake: !moving }, dtClamped, this.track, nowMs);
        collideCar(p.car, this.track.collision);
        p.sim += dtClamped * 1000;
        continue;
      }
      // For bots: skip stale-input check, use bot driver
      let steps: { input: CarInput; pose?: Pose }[];
      if (p.bot) {
        const others = [];
        for (const o of this.players.values()) if (o !== p && o.car && !o.offline) others.push(o.car);
        steps = [{ input: p.botDriver!.input(p.car, dtClamped, nowMs, others) }];
      } else if (p.steps) {
        steps = p.steps.take();
      } else {
        // drop stale input if client stopped sending (>1s)
        steps = [{ input: nowMs - p.lastInputAt > 1000 ? EMPTY_INPUT : p.input }];
      }
      const prevLap = p.car.lap;
      for (const { input, pose } of steps) {
        stepCar(p.car, input, dtClamped, this.track, nowMs);
        collideCar(p.car, this.track.collision);
        if (pose) this.adoptPose(p, p.car, pose);
        p.sim += dtClamped * 1000;
      }
      if (p.car.lap > prevLap) {
        this.broadcast({ t: "raceEvent", kind: "lap", playerId: p.id, data: { lap: p.car.lap, lapMs: Math.round(p.car.lapTimes.at(-1) ?? 0) } });
      }
      if (isRaceFinished(p.car, this.track.def.laps) && !p.car.finished) {
        p.car.finished = true;
        p.car.finishTimeMs = nowMs - this.raceStartedAt;
        this.broadcast({
          t: "raceEvent",
          kind: "finish",
          playerId: p.id,
          data: { totalTimeMs: p.car.finishTimeMs },
        });
      }
    }

    for (const p of this.players.values())
      if (p.car) p.peak = Math.max(Math.abs(p.car.speed) + Math.abs(p.car.lateral), p.peak - 12 * dtClamped);

    // car-vs-car contacts, finished cars included (they are still on the road).
    // Two passes settle groups; a car pushed into a rail is pushed back out.
    // Online players settle their own contacts (adoptPose), so theirs stay put here.
    const all = [...this.players.values()].filter((p) => p.car && !p.offline);
    const cars = all.map((p) => p.car!);
    const own = all.map((p) => !!p.steps && !p.car!.finished);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < cars.length; i++) {
        for (let j = i + 1; j < cars.length; j++) {
          if (own[i] && own[j]) continue;
          if (!resolveCarPair(own[i] ? { ...cars[i] } : cars[i], own[j] ? { ...cars[j] } : cars[j])) continue;
          if (!own[i]) collideCar(cars[i], this.track.collision);
          if (!own[j]) collideCar(cars[j], this.track.collision);
        }
      }
    }

    this.assignPositions();

    if (this.phase === "racing") {
      // once every human has crossed the line, give the rest 20 s, then end
      // (unfinished cars are classified DNF in their running order)
      const humans = [...this.players.values()].filter((p) => !p.bot && p.car && !p.gone);
      if (humans.length > 0 && humans.every((p) => p.car!.finished)) {
        this.endAt = Math.min(this.endAt ?? Infinity, nowMs + 20_000);
      } else if (humans.some((p) => p.car!.finished)) {
        this.endAt ??= nowMs + 60_000; // someone who went away can't hold up the results
      }
      // nobody waits for those who left; someone refreshing the page does get the time
      const racers = [...this.players.values()].filter((p) => p.car);
      if (racers.length > 0 && (racers.every((p) => p.car!.finished || p.gone) || (this.endAt != null && nowMs >= this.endAt))) {
        this.phase = "finished";
        this.sendResults();
        return;
      }
    }

    // one snapshot per server tick (TICK_HZ === SNAPSHOT_HZ)
    if (broadcast) this.broadcastSnapshot(nowMs);
  }

  /**
   * Take over the player's own result of a step. The physics is deterministic,
   * so without another car around it can only differ by rounding. Next to
   * another car, contacts are decided on the player's screen (where they
   * happen visibly) and accepted within what a contact can do. Anything else
   * keeps the server's result, and the player is corrected.
   */
  private adoptPose(p: Player, car: CarState, [x, z, heading, speed, lateral, air, vy]: Pose): void {
    const off = Math.hypot(x - car.x, z - car.z);
    if (off > 0.01 || Math.abs(speed - car.speed) > 0.05 || Math.abs(lateral - car.lateral) > 0.05) {
      let fastest = -1;
      for (const o of this.players.values()) {
        // 30 m: the other car is a round trip further on that screen
        if (o === p || !o.car || o.offline || Math.hypot(o.car.x - x, o.car.z - z) > 30) continue;
        fastest = Math.max(fastest, o.peak);
      }
      if (fastest < 0 || off > 2) return;
      // that screen shows the other car a moment earlier or later: leave some room
      const limit = Math.max(Math.abs(car.speed), fastest) + 4;
      if (Math.abs(speed) > limit || Math.abs(lateral) > limit || Math.abs(heading - car.heading) > 0.08) return;
      const probe = { ...car, x, z, heading, speed, lateral };
      collideCar(probe, this.track.collision);
      if (Math.hypot(probe.x - x, probe.z - z) > 0.3) return; // inside a wall
    }
    car.x = x;
    car.z = z;
    car.heading = heading;
    car.speed = speed;
    car.lateral = lateral;
    // the height follows from the place; rounding may only shift it a little
    if (Math.abs(air - car.air) < 0.5 && Math.abs(vy - car.vy) < 2) {
      car.air = air;
      car.vy = vy;
    }
  }

  private progressOf(car: CarState): number {
    // ordered progress: lap * N + cp, tiebreak by distance to next gate
    // (cp 0 = start/finish gate, expected after the last gate => counts as N so progress never drops)
    const n = this.track.checkpoints.length;
    const target = this.track.checkpoints[car.cp % n];
    const d = Math.hypot(car.x - target.x, car.z - target.z);
    return car.lap * n + (car.cp === 0 ? n : car.cp) - d / 1000;
  }

  /**
   * Whole-race progress 0..1 for the HUD progress bar: completed laps plus the
   * arc-length position on the centreline, clamped into the current gate
   * segment (the grid sits just behind the start line, and gate crossings lag
   * the projection by a few metres).
   */
  raceProgressOf(car: CarState): number {
    const laps = this.track.def.laps;
    if (car.finished || car.lap >= laps) return 1;
    const n = this.track.checkpoints.length;
    const lo = ((car.cp - 1 + n) % n) / n;
    const hi = car.cp === 0 ? 1 : car.cp / n;
    let s = this.track.project(car.x, car.z).s;
    if (car.cp === 0 && s < 0.5) s += 1;
    if (car.cp === 1 && s > 0.5) s -= 1;
    const frac = Math.min(hi, Math.max(lo, s));
    return Math.min(1, Math.max(0, (car.lap + frac) / laps));
  }

  /** Continuous progress in gate units (fraction from distance to the next gate); for gap estimates. */
  private gateProgressOf(car: CarState): number {
    const n = this.track.checkpoints.length;
    const target = this.track.checkpoints[car.cp % n];
    const d = Math.hypot(car.x - target.x, car.z - target.z);
    const frac = Math.min(1, d / this.track.avgCheckpointSpacing);
    return car.lap * n + (car.cp === 0 ? n : car.cp) - frac;
  }

  /** Finished cars by their time (they keep rolling after the line, so their place on the road says nothing), then the rest by progress. */
  private byRank = (a: Player, b: Player): number => {
    const x = a.car!, y = b.car!;
    if (x.finished && y.finished) return x.finishTimeMs! - y.finishTimeMs!;
    if (x.finished !== y.finished) return x.finished ? -1 : 1;
    if (a.offline !== b.offline) return a.offline ? 1 : -1;
    return this.progressOf(y) - this.progressOf(x);
  };

  private assignPositions() {
    const list = [...this.players.values()].filter((p) => p.car);
    list.sort(this.byRank);
    list.forEach((p, i) => {
      p.racePos = i + 1;
    });
  }

  private orderedPlayers(): Player[] {
    return [...this.players.values()]
      .filter((p) => p.car)
      .sort(this.byRank);
  }

  broadcastSnapshot(nowMs: number = Date.now()) {
    const cars: CarSnapshot[] = [];
    const ordered = this.orderedPlayers();
    for (let i = 0; i < ordered.length; i++) {
      const p = ordered[i];
      const c = p.car!;
      // arcade gap to the car ahead: gate-unit delta * mean gate spacing / avg speed, EMA-smoothed
      let gapMs = 0;
      if (i > 0) {
        const ahead = ordered[i - 1].car!;
        const gates = Math.max(0, this.gateProgressOf(ahead) - this.gateProgressOf(c));
        const meters = gates * this.track.avgCheckpointSpacing;
        const secs = meters / Math.max(8, (Math.abs(ahead.speed) + Math.abs(c.speed)) / 2);
        const raw = Math.min(99999, secs * 1000);
        const prev = this.gapEma.get(p.id);
        const smoothed = prev == null ? raw : prev + (raw - prev) * 0.3;
        this.gapEma.set(p.id, smoothed);
        gapMs = Math.round(smoothed);
      } else {
        this.gapEma.delete(p.id);
      }
      cars.push({
        id: p.id,
        x: round4(c.x),
        z: round4(c.z),
        heading: round4(c.heading),
        speed: round4(c.speed),
        lateral: round4(c.lateral),
        air: round4(c.air),
        vy: round4(c.vy),
        lap: Math.min(c.lap, this.track.def.laps),
        cp: c.cp,
        pos: p.racePos,
        nitro: round4(c.nitro),
        boosting: c.boosting,
        spent: c.nitroSpent || undefined,
        offline: (p.offline && !c.finished) || undefined,
        gapMs,
        prog: Math.round(this.raceProgressOf(c) * 1e4) / 1e4,
        sim: p.sim,
        ack: p.steps?.ack,
      });
    }
    this.tick++;
    this.broadcast({ t: "snapshot", tick: this.tick, serverTime: nowMs, cars, cpTotal: this.track.checkpoints.length });
  }

  sendResults(playerId?: string) {
    const standings = this.orderedPlayers().map((p) => ({
      playerId: p.id,
      name: p.name,
      bestLapMs: Math.round(p.car!.bestLapMs ?? 0),
      totalTimeMs: Math.round(p.car!.finishTimeMs ?? 0),
      bot: p.bot || undefined,
      finished: p.car!.finished,
      offline: p.offline || undefined,
    }));
    if (playerId) this.send(playerId, { t: "results", standings });
    else this.broadcast({ t: "results", standings });
  }

  /** Local races only: state for continuing after a page refresh. */
  save(): RoomSave {
    return {
      code: this.code, trackId: this.trackId, mode: this.mode, phase: this.phase,
      raceStartedAt: this.raceStartedAt, countdownStartedAt: this.countdownStartedAt, endAt: this.endAt,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, host: p.host, livery: p.livery, pace: p.botDriver?.pace, car: p.car })),
    };
  }

  static load(s: RoomSave): Room {
    const room = new Room(s.code, s.trackId, s.mode);
    for (const q of s.players) {
      const p = room.addPlayer(q.id, q.name, null, q.pace !== undefined);
      p.host = q.host;
      p.car = q.car && { ...q.car, air: q.car.air ?? 0, vy: q.car.vy ?? 0 };
      if (q.pace !== undefined) p.botDriver = new BotDriver(room.track, { pace: q.pace });
    }
    for (const q of s.players) room.players.get(q.id)!.livery = q.livery;
    room.phase = s.phase;
    room.raceStartedAt = s.raceStartedAt;
    room.countdownStartedAt = s.countdownStartedAt;
    room.endAt = s.endAt;
    return room;
  }
}
