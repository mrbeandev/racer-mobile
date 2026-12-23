// Wire protocol v1 — single source of truth for server + client.

export const PROTOCOL_VERSION = 7;
export const TICK_HZ = 30;
export const SNAPSHOT_HZ = 30; // = TICK_HZ: one snapshot per tick, even 33 ms spacing
/** Cars on the grid (bots included). */
export const MAX_PLAYERS = 8;
/** People in one online room. */
export const MAX_HUMANS = 6;
/** An online race needs this many people, all ready. */
export const MIN_HUMANS = 2;
export const RENDER_DELAY_MS = 60; // ~2 snapshot intervals (33 ms) of jitter cover
export const DEAD_RECKONING_MAX_MS = 250;

// ---- game modes ----

export type GameMode = "multi" | "vsai" | "solo";

export type RoomPhase = "lobby" | "countdown" | "racing" | "finished";

// ---- Client -> Server ----

export interface JoinMsg {
  t: "join";
  name: string;
  roomCode?: string;
  trackId?: string;
  mode?: GameMode;
  /** Number of AI bots for vsai mode (default 5, clamped so humans+bots <= MAX_PLAYERS). */
  bots?: number;
  /** Bot difficulty 0..2 (BOT_LEVELS). */
  level?: number;
  /** Livery index (liveries.ts). */
  car?: number;
  /** Secret from `joined`: takes the same seat back after a refresh or a dropped connection. */
  token?: string;
}

export type Pose = [x: number, z: number, heading: number, speed: number, lateral: number, air: number, vy: number];

export interface InputMsg {
  t: "input";
  /** Prediction step number: one input per TICK_HZ step (echoed back as CarSnapshot.ack). */
  seq: number;
  steer: number; // -1 (left) .. 1 (right)
  throttle: number; // 0..1
  brake: number; // 0..1
  handbrake: boolean;
  nitro: boolean; // held => burn nitro for extra thrust (if meter > 0)
  reset?: boolean; // back onto the road (one step)
  /** The car after this step on the player's screen. */
  pose?: Pose;
}

export interface StartMsg {
  t: "start";
}

/** Waiting room: the race starts when everybody is ready. */
export interface ReadyMsg {
  t: "ready";
  on: boolean;
}

/** Waiting room: take another car. */
export interface CarMsg {
  t: "car";
  car: number;
}

/** Waiting room, host only: race on another map. */
export interface TrackMsg {
  t: "track";
  trackId: string;
}

/** Leaving on purpose: free the seat now instead of keeping it for a reconnect. */
export interface LeaveMsg {
  t: "leave";
}

/** Host only, after the results: everybody back to the waiting room. */
export interface RematchMsg {
  t: "rematch";
}

// ---- phone controller ----
// The phone only ever talks to the game page, which merges it like any other
// input device. The server pairs the two and relays; when a direct WebRTC
// channel opens between them, inputs skip the server.

/** Game page: get a pairing code, or take an earlier one back after a refresh/reconnect. */
export interface PairMsg {
  t: "pair";
  code?: string;
  key?: string;
}

/** Phone joins with the code shown on the game screen. */
export interface CtlJoinMsg {
  t: "ctl_join";
  code: string;
}

/** Everything the phone is pressing right now (a full state, so a lost message can't stick). */
export interface CtlInputMsg {
  t: "ctl_input";
  /** Rises with every message; the game ignores older ones. */
  n: number;
  steer: number; // -1..1
  /** true: steer is a tilt angle; false: a left/right button the game ramps like a key. */
  analog: boolean;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  reset: boolean;
}

/** WebRTC offer/answer/candidate, passed through between phone and game page. */
export interface RtcMsg {
  t: "rtc";
  data: string;
}

/** WebRTC signalling between two players of a room; the server fills in `from`. */
export interface PeerMsg {
  t: "peer";
  to?: string;
  from?: string;
  data: string;
}

export type ClientMsg = PeerMsg | JoinMsg | InputMsg | StartMsg | ReadyMsg | CarMsg | TrackMsg | LeaveMsg | RematchMsg | PairMsg | CtlJoinMsg | CtlInputMsg | RtcMsg;

// ---- Server -> Client ----

export interface PlayerInfo {
  id: string;
  name: string;
  host: boolean;
  ready: boolean;
  /** Connection lost; the seat is kept for a moment. */
  away?: boolean;
  car: number;
  bot?: boolean;
}

export interface CarSnapshot {
  id: string;
  x: number;
  z: number;
  heading: number; // radians
  speed: number; // m/s
  lateral: number; // m/s sideways (drift), needed for client-side prediction
  air: number; // height above the ground, m
  vy: number; // vertical speed, m/s
  lap: number;
  cp: number; // next checkpoint gate index expected (0 = start/finish gate)
  pos: number; // race position 1..N
  nitro: number; // 0..1 boost meter remaining
  boosting: boolean; // nitro thrust currently applied
  spent?: boolean; // nitro locked until the button is released
  offline?: boolean; // player left or lost the connection: car parked, ranked last
  gapMs: number; // estimated time gap to the car ahead, ms; 0 for the leader
  prog?: number; // whole-race progress 0..1 (start line -> finish after the last lap)
  /** Milliseconds this car has been simulated since GO: its own clock, even when its inputs arrive in bursts. */
  sim: number;
  /** Last input sequence applied by the server (humans only; for client prediction). */
  ack?: number;
}

export interface SnapshotMsg {
  t: "snapshot";
  tick: number;
  serverTime: number;
  cpTotal: number; // checkpoint gates per lap (including the start/finish gate)
  cars: CarSnapshot[];
}

export interface JoinedMsg {
  t: "joined";
  protocolVersion: number;
  playerId: string;
  /** Only this player gets it (player ids are visible to the whole room). */
  token?: string;
  roomCode: string;
  trackId: string;
  players: PlayerInfo[];
  hostId: string;
  mode?: GameMode;
  /** Room phase at join time, so a refreshed page resumes the same screen. */
  phase: RoomPhase;
  /** Server epoch ms when the race started (racing/finished phases only). */
  raceStartedAt?: number;
}

export interface LobbyMsg {
  t: "lobby";
  players: PlayerInfo[];
  hostId: string;
  trackId: string;
  mode?: GameMode;
  phase: RoomPhase;
}

export interface CountdownMsg {
  t: "countdown";
  seconds: number;
}

export interface RaceEventMsg {
  t: "raceEvent";
  kind: "lap" | "finish";
  playerId: string;
  data?: Record<string, number | string>;
}

export interface ResultsMsg {
  t: "results";
  standings: { playerId: string; name: string; bestLapMs: number; totalTimeMs: number; bot?: boolean; finished?: boolean; offline?: boolean }[];
}

export interface ErrorMsg {
  t: "error";
  message: string;
}

/** Answer to `pair`; `key` proves ownership when taking the code back. */
export interface PairCodeMsg {
  t: "pairCode";
  code: string;
  key: string;
}

/** To the phone: paired (sent again whenever the game page comes back). */
export interface CtlOkMsg {
  t: "ctl_ok";
}

/** To the game page: its phone connected or left. */
export interface CtlStatusMsg {
  t: "ctlStatus";
  connected: boolean;
}

export type ServerMsg =
  | JoinedMsg
  | LobbyMsg
  | CountdownMsg
  | SnapshotMsg
  | RaceEventMsg
  | ResultsMsg
  | PairCodeMsg
  | CtlOkMsg
  | CtlStatusMsg
  | CtlInputMsg
  | RtcMsg
  | PeerMsg
  | ErrorMsg;

// ---- helpers ----

export function isClientMsg(m: unknown): m is ClientMsg {
  if (typeof m !== "object" || m === null) return false;
  const t = (m as { t?: unknown }).t;
  return (
    t === "join" ||
    t === "input" ||
    t === "start" ||
    t === "ready" ||
    t === "car" ||
    t === "track" ||
    t === "leave" ||
    t === "rematch" ||
    t === "pair" ||
    t === "ctl_join" ||
    t === "ctl_input" ||
    t === "rtc" ||
    t === "peer"
  );
}

/** Finer rounding for the pose: 0.01 rad steps made turn rates and prediction noisy. */
export function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---- compact snapshots (30 per second to every player: worth a third of the bytes) ----

export interface PackedSnapshot {
  t: "s";
  k: number;
  at: number;
  n: number;
  c: (string | number)[][];
}

export function packSnapshot(m: SnapshotMsg): PackedSnapshot {
  return {
    t: "s", k: m.tick, at: Math.round(m.serverTime), n: m.cpTotal,
    c: m.cars.map((c) => [
      c.id, c.x, c.z, c.heading, c.speed, c.lateral, c.lap, c.cp, c.pos, c.nitro,
      (c.boosting ? 1 : 0) | (c.spent ? 2 : 0) | (c.offline ? 4 : 0), c.gapMs, c.prog ?? 0, Math.round(c.sim), c.ack ?? -1, c.air, c.vy,
    ]),
  };
}

export function unpackSnapshot(p: PackedSnapshot): SnapshotMsg {
  return {
    t: "snapshot", tick: p.k, serverTime: p.at, cpTotal: p.n,
    cars: p.c.map((r) => {
      const [x, z, heading, speed, lateral, lap, cp, pos, nitro, flags, gapMs, prog, sim, ack, air, vy] = r.slice(1) as number[];
      return {
        id: r[0] as string, x, z, heading, speed, lateral, air, vy, lap, cp, pos, nitro, gapMs, prog, sim,
        boosting: !!(flags & 1), spent: !!(flags & 2) || undefined, offline: !!(flags & 4) || undefined, ack: ack < 0 ? undefined : ack,
      };
    }),
  };
}
