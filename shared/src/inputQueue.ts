import { EMPTY_INPUT, type CarInput } from "./physics.js";
import type { Pose } from "./protocol.js";

/** Most steps a car may run in one tick while catching up after a late burst. */
const MAX_STEPS_PER_TICK = 6;
/** Unused step allowance kept for catching up (~2 s); also the speed-hack bound. */
const MAX_CREDIT = 60;
/**
 * A backlog beyond the allowance would delay every later input, so it is
 * skipped; but only once it has lasted. Right after a host freeze the missed
 * ticks are still being caught up and will use it.
 */
const SPARE_DEPTH = 4;
const SKIP_AFTER_TICKS = 60;
/** With no input for this many ticks (~1.5 s) the car coasts instead of waiting. */
const COAST_AFTER_TICKS = 45;

export interface Step {
  seq: number;
  input: CarInput;
  /** The car after this step on the player's screen. */
  pose?: Pose;
}

/**
 * Per-player queue of client simulation steps. The client sends exactly one
 * input per 30 Hz prediction step and the server runs exactly one physics step
 * per input, so both sides integrate the same steps however unevenly the
 * packets arrive. Steps run as soon as they arrive: every car has its own
 * clock (CarSnapshot.sim), so other players still see it move evenly.
 */
export class InputQueue {
  private queue: Step[] = [];
  private lastQueued = 0;
  private credit = 2;
  private dryTicks = 0;
  private excessTicks = 0;
  /** Sequence number of the last step applied (echoed to the client as `ack`). */
  ack = 0;

  push(seq: number, input: CarInput, pose?: Pose): void {
    if (seq <= this.lastQueued) return;
    this.lastQueued = seq;
    this.queue.push({ seq, input, pose });
    // memory bound; take() trims to what may actually run
    if (this.queue.length > MAX_CREDIT + SPARE_DEPTH) this.queue.shift();
  }

  /** Steps to simulate this tick (none while waiting for a late packet). */
  take(): Step[] {
    this.credit = Math.min(MAX_CREDIT, this.credit + 1);
    if (this.queue.length === 0) {
      if (++this.dryTicks <= COAST_AFTER_TICKS) return [];
      this.credit = 0;
      return [{ seq: this.ack, input: EMPTY_INPUT }];
    }
    this.dryTicks = 0;
    this.excessTicks = this.queue.length > this.credit + SPARE_DEPTH ? this.excessTicks + 1 : 0;
    if (this.excessTicks > SKIP_AFTER_TICKS)
      while (this.queue.length > this.credit + SPARE_DEPTH) this.ack = this.queue.shift()!.seq;
    const out = this.queue.splice(0, Math.min(MAX_STEPS_PER_TICK, Math.floor(this.credit)));
    this.credit -= out.length;
    if (out.length) this.ack = out[out.length - 1].seq;
    return out;
  }
}
