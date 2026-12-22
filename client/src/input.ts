/** Keyboard + touch input for the game. Produces DriveInput samples. */

import { steerRate } from "./settings.js";

/* ── steer ramps (shared with keyboard) ─────────────────── */

export const STEER_RAMP_UP = 6;
export const STEER_REVERSE = 6;
export const STEER_RETURN = 5;

export function stepSteer(steer: number, target: number, dt: number): number {
  let rate: number;
  if (target === 0) {
    rate = STEER_RETURN;
  } else if (steer === 0 || Math.sign(steer) === Math.sign(target)) {
    rate = STEER_RAMP_UP * (0.35 + 0.65 * Math.abs(steer));
  } else {
    rate = STEER_REVERSE;
  }
  const maxStep = rate * dt;
  const diff = target - steer;
  const next = Math.abs(diff) <= maxStep ? target : steer + Math.sign(diff) * maxStep;
  return Math.max(-1, Math.min(1, next));
}

/* ── DriveInput shape ───────────────────────────────────── */

export interface DriveInput {
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  /** Put the car back on the road. */
  reset?: boolean;
}

/* ═══════════════════════════════════════════════════════════
   KeyboardInput — desktop keyboard handling
   ═══════════════════════════════════════════════════════════ */

export class KeyboardInput {
  private keys = new Set<string>();
  private steer = 0;
  private lastSampleMs = performance.now();

  constructor() {
    window.addEventListener("keydown", e => this.keys.add(e.code));
    window.addEventListener("keyup", e => this.keys.delete(e.code));
    // keyup is never delivered to an unfocused page: release everything
    window.addEventListener("blur", () => this.keys.clear());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.keys.clear(); });
  }

  sample(): DriveInput {
    const k = this.keys;
    const nowMs = performance.now();
    const dt = Math.min(0.1, Math.max(0, (nowMs - this.lastSampleMs) / 1000));
    this.lastSampleMs = nowMs;
    let target = 0;
    if (k.has("ArrowLeft") || k.has("KeyA")) target -= 1;
    if (k.has("ArrowRight") || k.has("KeyD")) target += 1;
    this.steer = stepSteer(this.steer, target, dt * steerRate());
    return {
      steer: this.steer,
      throttle: k.has("ArrowUp") || k.has("KeyW") ? 1 : 0,
      brake: k.has("ArrowDown") || k.has("KeyS") ? 1 : 0,
      handbrake: k.has("Space"),
      nitro: k.has("ShiftLeft") || k.has("ShiftRight") || k.has("KeyN"),
      reset: k.has("KeyR"),
    };
  }
}

/* ═══════════════════════════════════════════════════════════
   Touch input state — shared so main.ts can read it
   ═══════════════════════════════════════════════════════════ */

/** Current touch button presses from on-screen keys during a race. */
/** Live on-screen button state, written by ui/touchControls.ts. */
export const touchState = {
  left: false,
  right: false,
  gas: false,
  brake: false,
  nitro: false,
  drift: false,
  reset: false,
};

let touchSteer = 0;
let touchLastMs = performance.now();

/** On-screen keys as a DriveInput; steering ramps exactly like the keyboard. */
export function touchInput(): DriveInput {
  const now = performance.now();
  const dt = Math.min(0.1, (now - touchLastMs) / 1000);
  touchLastMs = now;
  const target = (touchState.right ? 1 : 0) - (touchState.left ? 1 : 0);
  touchSteer = stepSteer(touchSteer, target, dt * steerRate());
  return {
    steer: touchSteer,
    throttle: touchState.gas ? 1 : 0,
    brake: touchState.brake ? 1 : 0,
    handbrake: touchState.drift,
    nitro: touchState.nitro,
    reset: touchState.reset,
  };
}

