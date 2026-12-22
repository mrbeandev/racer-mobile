import {
  TICK_HZ,
  TrackRuntime,
  getTrack,
  makeCar,
  stepCar,
  collideCar,
  advanceCar,
  resolveCarPair,
  round4,
  type Pose,
  type CarBody,
  type CarInput,
  type CarSnapshot,
  type CarState,
} from "@racer/shared";

const tracks = new Map<string, TrackRuntime>();

/** Shared TrackRuntime (samples, checkpoints, scenery collision) for local prediction. */
export function predictionTrack(trackId: string): TrackRuntime {
  let track = tracks.get(trackId);
  if (!track) {
    track = new TrackRuntime(getTrack(trackId));
    tracks.set(trackId, track);
  }
  return track;
}

/** Another car with its turn rate (rad/s), so it can be moved forward in time. */
export interface OtherCar extends CarBody {
  yawRate: number;
}

interface HistoryEntry {
  /** Step number, sent to the server with this input. */
  seq: number;
  input: CarInput;
  /** The car after this step. */
  car: CarState;
}

function cloneCar(c: CarState): CarState {
  return { ...c, lapTimes: c.lapTimes.slice() };
}

/**
 * Client-side prediction for the local car (Gambetta's Fast-Paced Multiplayer):
 * run the exact shared physics immediately on local input, keep a short history
 * of applied steps, and when an authoritative snapshot arrives with the last
 * step the server ran (ack), restart from the server state and replay the steps
 * it has not run yet. The server runs one physics step per step input and
 * accepts our own contacts, so normally its state equals ours at that step and
 * nothing happens at all. A real difference is replayed and shown as a short
 * decaying correction instead of a snap.
 */
export class LocalPredictor {
  private car: CarState;
  private history: HistoryEntry[] = [];
  private accum = 0;
  private synced = false;
  private seq = 0;
  /** The car's own clock as the server counts it (CarSnapshot.sim), ms. */
  simMs = 0;
  /** Yaw rate (rad/s) of the last simulated step, used to render between fixed steps. */
  private yawRate = 0;
  private corrX = 0;
  private corrZ = 0;
  private corrHeading = 0;
  /** Called with the push (world m/s) our car just gave another one. */
  onContact: (id: string, dvx: number, dvz: number) => void = () => {};
  /** When we last felt each car ourselves, ms. */
  private felt = new Map<string, number>();

  constructor(private readonly track: TrackRuntime) {
    this.car = makeCar(0, 0, 0);
  }

  /** Predicted boost meter 0..1. */
  get nitro(): number {
    return this.car.nitro;
  }

  /** Forget unacknowledged steps (the server starts a fresh queue after a reconnect). */
  reset(): void {
    this.history = [];
    this.synced = false;
    this.accum = 0;
    // step numbers keep counting: inputs still in flight must stay older than new ones
    this.corrX = this.corrZ = this.corrHeading = 0;
  }

  get active(): boolean {
    return this.synced;
  }

  /** Seconds the predicted car is ahead of the newest snapshot. */
  get leadSec(): number {
    return this.history.length / TICK_HZ;
  }

  /** Handle car-vs-car contacts; `others` must be at the same moment as `car`. */
  private resolveAgainstOthers(car: CarState, others: readonly CarBody[]): void {
    for (const o of others) {
      // resolveCarPair mutates both; give it a scratch copy of the other car so
      // the caller's render/snapshot objects stay untouched
      if (resolveCarPair(car, { x: o.x, z: o.z, heading: o.heading, speed: o.speed, lateral: o.lateral, air: o.air }))
        collideCar(car, this.track.collision); // same order as the server: never left inside a rail
    }
  }

  /**
   * Another player's page says its car pushed ours. On that screen it has
   * already bounced off, so here the two may never touch; if we did feel the
   * crash ourselves, it is the same one and must not count twice.
   */
  shove(id: string, dvx: number, dvz: number, nowMs = Date.now()): void {
    if (!this.synced || nowMs - (this.felt.get(id) ?? -Infinity) < 400) return;
    const k = Math.min(1, 40 / (Math.hypot(dvx, dvz) || 1));
    const s = Math.sin(this.car.heading), c = Math.cos(this.car.heading);
    this.car.speed += (dvx * s + dvz * c) * k;
    this.car.lateral += (dvx * c - dvz * s) * k;
  }

  /** Rebuild the predicted state from an authoritative snapshot. */
  reconcile(snap: CarSnapshot, nowMs = Date.now(), others: readonly OtherCar[] = []): void {
    this.simMs = snap.sim + (this.history.filter((e) => e.seq > (snap.ack ?? -1)).length * 1000) / TICK_HZ;
    if (this.synced && snap.ack !== undefined) {
      const at = this.history.findIndex((e) => e.seq === snap.ack);
      const mine = this.history[at]?.car;
      const same = mine && Math.hypot(mine.x - snap.x, mine.z - snap.z) < 0.03 &&
        Math.abs(mine.speed - snap.speed) < 0.1 && Math.abs(mine.lateral - snap.lateral) < 0.1 && Math.abs(mine.nitro - snap.nitro) < 0.02 && Math.abs(mine.air - snap.air) < 0.1;
      if (same) this.history.splice(0, at); // keep the acknowledged step: the next snapshot may repeat it
      if (same || (at < 0 && this.history.length > 0 && snap.ack < this.history[0].seq)) return;
    }
    const prev = this.synced ? cloneCar(this.car) : null;

    const base = makeCar(snap.x, snap.z, snap.heading);
    base.speed = snap.speed;
    base.lateral = snap.lateral;
    base.air = snap.air;
    base.vy = snap.vy;
    base.lap = snap.lap;
    base.cp = snap.cp;
    base.nitro = snap.nitro;
    base.boosting = snap.boosting;
    base.nitroSpent = snap.spent;

    // forget the steps the server has run, replay the rest on its state
    const ack = snap.ack ?? 0;
    let done = 0;
    while (done < this.history.length && this.history[done].seq <= ack) done++;
    this.history.splice(0, done);
    this.synced = true;

    const sim = base;
    const dt = 1 / TICK_HZ;
    let t = 0;
    for (const e of this.history) {
      t += dt;
      const h0 = sim.heading;
      stepCar(sim, e.input, dt, this.track, nowMs);
      collideCar(sim, this.track.collision);
      // the others keep driving while we replay; at their snapshot spot they'd be ghosts to crash into
      this.resolveAgainstOthers(sim, others.map((o) => advanceCar(o, o.yawRate, t)));
      this.yawRate = wrapAngle(sim.heading - h0) / dt;
      e.car = cloneCar(sim);
    }
    this.car = sim;

    // Turn the reconciliation difference between old and new prediction into a
    // short visual correction (teleports / respawns snap instead).
    if (prev) {
      const dx = prev.x - sim.x;
      const dz = prev.z - sim.z;
      let dh = prev.heading - sim.heading;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      if (Math.hypot(dx, dz) > 20 || Math.abs(dh) > 1.5) {
        this.corrX = this.corrZ = this.corrHeading = 0;
      } else {
        // add to whatever is still decaying: replacing it made the car jump
        this.corrX += dx;
        this.corrZ += dz;
        this.corrHeading += dh;
      }
    }
  }

  /** Advance prediction at the fixed server tick rate; `send` gets each step's input. */
  update(
    dt: number,
    input: CarInput,
    send: (seq: number, input: CarInput, pose: Pose) => void,
    nowMs = Date.now(),
    others: readonly (CarBody & { id?: string })[] = []
  ): void {
    if (!this.synced) return;
    this.accum = Math.min(0.1, this.accum + Math.max(0, dt));
    const stepDt = 1 / TICK_HZ;
    let steps = 0;
    while (this.accum >= stepDt && steps < 4) {
      this.accum -= stepDt;
      steps++;
      const h0 = this.car.heading;
      stepCar(this.car, input, stepDt, this.track, nowMs);
      collideCar(this.car, this.track.collision);
      const { x, z } = this.car;
      for (const o of others) {
        const b = { x: o.x, z: o.z, heading: o.heading, speed: o.speed, lateral: o.lateral ?? 0, air: o.air };
        if (!resolveCarPair(this.car, b)) continue;
        collideCar(this.car, this.track.collision);
        const df = b.speed - o.speed, dl = b.lateral - (o.lateral ?? 0);
        if (!o.id || Math.hypot(df, dl) < 0.3) continue;
        this.felt.set(o.id, nowMs);
        const s = Math.sin(o.heading), c = Math.cos(o.heading);
        this.onContact(o.id, s * df + c * dl, c * df - s * dl);
      }
      // a contact shoves the car back out by up to a metre: glide there instead of snapping
      this.corrX += x - this.car.x;
      this.corrZ += z - this.car.z;
      this.yawRate = wrapAngle(this.car.heading - h0) / stepDt;
      // exactly what the server will hold after adopting it
      const c = this.car;
      c.x = round4(c.x);
      c.z = round4(c.z);
      c.heading = round4(c.heading);
      c.speed = round4(c.speed);
      c.lateral = round4(c.lateral);
      c.air = round4(c.air);
      c.vy = round4(c.vy);
      const seq = ++this.seq;
      this.simMs += 1000 / TICK_HZ;
      this.history.push({ seq, input: { ...input }, car: cloneCar(c) });
      send(seq, input, [c.x, c.z, c.heading, c.speed, c.lateral, c.air, c.vy]);
    }
    if (this.history.length > 120) this.history.splice(0, this.history.length - 120);
  }

  /** Write the predicted state (+ decaying correction) into the rendered local car. */
  applyTo(car: { x: number; z: number; heading: number; speed: number; boosting?: boolean; lateral?: number; air?: number }, dt: number): void {
    if (!this.synced) return;
    const decay = Math.exp(-Math.max(0, dt) / 0.1);
    this.corrX *= decay;
    this.corrZ *= decay;
    this.corrHeading *= decay;
    if (Math.abs(this.corrX) < 0.001) this.corrX = 0;
    if (Math.abs(this.corrZ) < 0.001) this.corrZ = 0;
    if (Math.abs(this.corrHeading) < 0.0005) this.corrHeading = 0;

    // The simulation step is fixed at TICK_HZ (30 Hz), but rendering runs at
    // the display rate. Advance the rendered pose by the leftover accumulator
    // time so the car and chase camera move continuously instead of stepping
    // 30 times a second (which made the whole view jitter).
    const ahead = Math.max(0, Math.min(1 / TICK_HZ, this.accum));
    const h = this.car.heading;
    const fx = Math.sin(h);
    const fz = Math.cos(h);
    const vx = fx * this.car.speed + fz * this.car.lateral;
    const vz = fz * this.car.speed - fx * this.car.lateral;
    car.x = this.car.x + vx * ahead + this.corrX;
    car.z = this.car.z + vz * ahead + this.corrZ;
    car.heading = h + this.yawRate * ahead + this.corrHeading;
    car.speed = this.car.speed;
    car.boosting = this.car.boosting;
    car.lateral = this.car.lateral;
    if (this.car.air > 0) {
      const g = this.track;
      const y = g.groundAt(this.car.x, this.car.z) + this.car.air + this.car.vy * ahead;
      car.air = Math.max(0, y - g.groundAt(car.x, car.z));
    } else car.air = 0;
  }
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}
