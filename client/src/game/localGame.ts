import {
  BOT_LEVELS, MAX_PLAYERS, PROTOCOL_VERSION, Room, liveryIndex,
  type CarInput, type CarSnapshot, type GameMode, type RoomSave, type ServerMsg,
} from "@racer/shared";
import type { RenderCar } from "./netstate.js";

const STEP = 1 / 60;
const KEY = "racer-local-race";
const ME = "me";

interface Saved { now: number; room: RoomSave }

/**
 * Solo and vs-AI races, run inside the page with the same Room the server
 * uses. No network: no lag, no corrections, every contact is exactly what is
 * drawn, and the race can pause. Speaks the server's messages, so the rest of
 * the client doesn't care where a race runs.
 */
export class LocalGame {
  private accum = 0;
  private prev = new Map<string, CarSnapshot>();
  private cur: CarSnapshot[] = [];
  private savedAt = 0;
  private closed = false;

  private constructor(private room: Room, private now: number, private emit: (m: ServerMsg) => void) {
    room.broadcast = (m) => {
      if (m.t === "snapshot") {
        this.prev = new Map(this.cur.map((c) => [c.id, c]));
        this.cur = m.cars;
      }
      emit(m);
    };
  }

  static create(
    o: { name: string; mode: GameMode; trackId: string; bots: number; level: number; car: number },
    emit: (m: ServerMsg) => void
  ): LocalGame {
    const code = "L" + Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "X");
    const room = new Room(code, o.trackId, o.mode);
    const level = o.level in BOT_LEVELS ? o.level : 1;
    if (o.mode === "vsai") for (let i = 0; i < Math.min(o.bots, MAX_PLAYERS - 1); i++) room.addBotFromPool(level);
    room.addPlayer(ME, o.name, null, false, liveryIndex(o.car)); // after the bots: the player starts last
    return new LocalGame(room, Date.now(), emit);
  }

  /** Continue the race of a refreshed page. */
  static resume(code: string, emit: (m: ServerMsg) => void): LocalGame | null {
    try {
      const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Saved | null;
      return s && s.room.code === code ? new LocalGame(Room.load(s.room), s.now, emit) : null;
    } catch {
      return null;
    }
  }

  /** Announce the room (call once, after the caller has stored this game). */
  open(): void {
    const r = this.room;
    this.emit({
      t: "joined", protocolVersion: PROTOCOL_VERSION, playerId: ME, roomCode: r.code, trackId: r.trackId,
      players: r.playerList(), hostId: ME, mode: r.mode, phase: r.phase,
    });
    if (r.phase !== "lobby") r.broadcastSnapshot(this.now); // a resumed race opens paused: show the cars
    if (r.phase === "countdown") this.emit({ t: "countdown", seconds: r.countdownRemainingSeconds() });
    if (r.phase === "finished") r.sendResults();
    this.save();
  }

  start(): void {
    this.room.startCountdown(this.now);
  }

  rematch(): void {
    this.cur = [];
    this.room.rematch(this.now);
  }

  /** Start over from the grid, mid-race. */
  restart(): void {
    this.room.phase = "finished";
    this.rematch();
  }

  /** Race time in ms (stops while paused). */
  get raceMs(): number {
    return this.now - this.room.raceStartedAt;
  }

  /** Advance by real time; returns how many physics steps ran. */
  step(dt: number, input: CarInput): number {
    const me = this.room.players.get(ME)!;
    this.accum = Math.min(0.1, this.accum + dt);
    let n = 0;
    while (this.accum >= STEP) {
      this.accum -= STEP;
      this.now += STEP * 1000;
      me.input = input;
      me.lastInputAt = this.now;
      this.room.update(STEP, this.now);
      n++;
    }
    if (this.now - this.savedAt > 2000) this.save();
    return n;
  }

  /** All cars between the last two steps, everyone at the same moment. */
  cars(): RenderCar[] {
    const k = this.accum / STEP;
    return this.cur.map((c) => {
      const p = this.prev.get(c.id) ?? c;
      // a reset to the track is a jump, not a slide across the grass
      if (Math.hypot(c.x - p.x, c.z - p.z) > 3) return { ...c };
      const turn = Math.atan2(Math.sin(c.heading - p.heading), Math.cos(c.heading - p.heading));
      const mix = (a: number, b: number) => a + (b - a) * k;
      const x = mix(p.x, c.x), z = mix(p.z, c.z);
      return {
        air: this.room.track.airBetween(p, c, k, x, z),
        id: c.id, lap: c.lap, pos: c.pos, boosting: c.boosting,
        x, z, heading: p.heading + turn * k,
        speed: mix(p.speed, c.speed), lateral: mix(p.lateral, c.lateral),
      };
    });
  }

  save(): void {
    if (this.closed) return;
    this.savedAt = this.now;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ now: this.now, room: this.room.save() } satisfies Saved));
    } catch { /* private mode: a refresh starts over */ }
  }

  /** Leaving on purpose: nothing to come back to. */
  discard(): void {
    this.closed = true;
    try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
  }
}
