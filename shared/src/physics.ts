import { PHYSICS } from "./tuning.js";
import type { TrackRuntime } from "./trackRuntime.js";

export interface CarState {
  x: number;
  z: number;
  heading: number; // radians, 0 = +z
  speed: number; // m/s along heading
  lateral: number; // m/s sideways (drift)
  air: number; // height above the ground, m (0 = wheels down)
  vy: number; // vertical speed, m/s
  lap: number;
  cp: number; // next checkpoint index expected
  finished: boolean;
  finishTimeMs: number | null;
  lapTimes: number[];
  lastCpTimeMs: number | null;
  bestLapMs: number | null;
  nitro: number; // boost meter 0..1
  boosting: boolean; // nitro thrust applied this tick
  /** Tank ran dry with the button still down: no boost until it is released. */
  nitroSpent?: boolean;
}

export interface CarInput {
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
  /** Put the car back on the road, facing forward (one step only). */
  reset?: boolean;
}

export const EMPTY_INPUT: CarInput = { steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false };

export function makeCar(x: number, z: number, heading: number): CarState {
  return {
    x,
    z,
    heading,
    speed: 0,
    lateral: 0,
    air: 0,
    vy: 0,
    lap: 0,
    cp: 1, // cp 0 = start/finish; expect 1 next
    finished: false,
    finishTimeMs: null,
    lapTimes: [],
    lastCpTimeMs: null,
    bestLapMs: null,
    nitro: 1,
    boosting: false,
  };
}

/** One physics step. dt in seconds. Mutates and returns car. */
export function stepCar(car: CarState, input: CarInput, dt: number, track: TrackRuntime, nowMs: number): void {
  const P = PHYSICS;
  if (input.reset) {
    const i = track.nearest(car.x, car.z);
    const [x, z] = track.samples[i];
    const [nx, nz] = track.samples[(i + 1) % track.samples.length];
    car.x = x;
    car.z = z;
    car.heading = Math.atan2(nx - x, nz - z);
    car.speed = car.lateral = car.air = car.vy = 0;
    return;
  }
  const flying = car.air > P.airborneAt;
  const onTrack = flying || track.project(car.x, car.z).dist <= track.def.halfWidth + 1;
  const ground0 = track.groundAt(car.x, car.z);
  const onRamp = track.scenery.rampAt(car.x, car.z) > 0;

  // nitro: held + meter left => boost, otherwise regen (and charge while drifting).
  // Without the lockout, a held button re-fired on every sliver of regen and
  // the flames never went out.
  if (!input.nitro) car.nitroSpent = false;
  const boosting = input.nitro && !car.nitroSpent && car.nitro > 0;
  car.boosting = boosting;
  if (boosting) {
    car.nitro -= P.nitroDrainPerSec * dt;
    if (car.nitro <= 0) car.nitroSpent = true;
  } else {
    car.nitro += P.nitroRegenPerSec * dt;
    if (flying) car.nitro += P.nitroAirChargePerSec * dt;
    else if (input.handbrake && Math.abs(car.speed) > 8) car.nitro += P.nitroDriftChargePerSec * dt;
  }
  car.nitro = Math.max(0, Math.min(1, car.nitro));

  // longitudinal
  let accel = input.throttle * P.engineAccel * (boosting ? P.nitroAccelMul : 1);
  if (car.speed > 0.5) {
    // moving forward: brake
    accel -= input.brake * P.brakeDecel;
  } else if (input.brake > 0 && input.throttle === 0) {
    // stopped or rolling back: brake/back key drives in reverse (unstick from rails/rocks)
    accel -= input.brake * P.reverseAccel;
  }
  accel -= car.speed * P.drag;
  accel -= Math.sign(car.speed) * P.rollingFriction * (Math.abs(car.speed) > 0.05 ? 1 : 0);
  if (input.handbrake) accel -= Math.sign(car.speed) * P.brakeDecel * 0.6;
  if (flying) accel = boosting ? 6 : -car.speed * 0.05; // wheels in the air
  else if (Math.abs(car.speed) > 2) accel -= P.slopePull * Math.max(-0.4, Math.min(0.4, car.vy / car.speed));
  const before = car.speed;
  car.speed += accel * dt;
  // friction and the handbrake stop a car, they never push it the other way
  if (input.throttle === 0 && input.brake === 0 && !flying && before * car.speed < 0) car.speed = 0;

  const maxSpeed = (onTrack ? P.maxSpeed : P.maxSpeed * P.offTrackMaxSpeedMul) * (boosting ? P.nitroMaxSpeedMul : 1);
  car.speed = Math.max(-P.maxReverseSpeed, Math.min(maxSpeed, car.speed));
  if (Math.abs(car.speed) < 0.05 && input.throttle === 0 && input.brake === 0) car.speed = 0;

  // steering — yaw rate scales with speed, saturating
  const steerFactor = Math.min(1, Math.abs(car.speed) / P.steerSatSpeed);
  const reverse = car.speed < 0 ? -1 : 1;
  // damp max yaw above steerSatSpeed so partial steer stays a gentle arc at speed
  const steerIn = Math.max(-1, Math.min(1, input.steer));
  const highSpeedDamp = 1 / (1 + Math.max(0, Math.abs(car.speed) - P.steerSatSpeed) * P.steerSpeedFalloff);
  // screen-right steer must yaw the car toward its right; with forward=(sin h, cos h)
  // and a right-handed Y-up world viewed from behind, that is NEGATIVE heading change
  let yaw = -steerIn * P.steerRate * steerFactor * highSpeedDamp * reverse;
  if (input.handbrake && Math.abs(car.speed) > 3) yaw *= P.handbrakeYawBoost;
  if (flying) yaw *= P.airSteer;
  car.heading += yaw * dt;

  // lateral slip (drift): handbrake or sharp steering at speed pushes the car sideways
  const slipTarget = flying ? car.lateral : input.handbrake ? yaw * car.speed * 0.35 : 0;
  car.lateral += (slipTarget - car.lateral) * Math.min(1, P.grip * dt);
  if (!input.handbrake && !flying) car.lateral *= Math.max(0, 1 - P.grip * dt);

  // integrate with anti-teleport clamp
  const forwardX = Math.sin(car.heading);
  const forwardZ = Math.cos(car.heading);
  const rightX = forwardZ;
  const rightZ = -forwardX;
  let vx = forwardX * car.speed + rightX * car.lateral;
  let vz = forwardZ * car.speed + rightZ * car.lateral;
  const vmag = Math.hypot(vx, vz);
  if (vmag * dt > P.maxStepPerTick) {
    const k = P.maxStepPerTick / (vmag * dt);
    vx *= k;
    vz *= k;
  }
  car.x += vx * dt;
  car.z += vz * dt;

  // vertical: only a ramp launches the car. Anywhere else the wheels stay down;
  // taking off from every small crest made it hop along the road.
  const ground = track.groundAt(car.x, car.z);
  const fall = car.vy - P.gravity * dt;
  const above = ground0 + car.air + fall * dt - ground;
  if (above > 0.01 && (car.air > 0 || onRamp)) {
    car.air = above;
    car.vy = fall;
  } else {
    const climb = (ground - ground0 - car.air) / dt;
    const most = Math.abs(car.speed) * 0.45 + 0.5; // driving into the back of a ramp is not a launch
    car.air = 0;
    car.vy = Math.max(-most, Math.min(most, climb));
  }

  // off-track extra drag
  if (!onTrack) {
    car.speed *= Math.max(0, 1 - P.drag * P.offTrackDragMul * dt);
  }

  // checkpoint progression (ordered gates; cp wraps to lap)
  const cps = track.checkpoints;
  const target = cps[car.cp % cps.length];
  const d = Math.hypot(car.x - target.x, car.z - target.z);
  if (d < P.checkpointRadius) {
    const wasLapGate = car.cp === 0;
    car.cp = (car.cp + 1) % cps.length;
    if (wasLapGate) {
      // crossed start/finish => lap complete
      car.lap += 1;
      if (car.lastCpTimeMs != null) {
        const lapMs = nowMs - car.lastCpTimeMs;
        car.lapTimes.push(lapMs);
        if (car.bestLapMs == null || lapMs < car.bestLapMs) car.bestLapMs = lapMs;
      }
      car.lastCpTimeMs = nowMs;
    }
  }
}

export function isRaceFinished(car: CarState, laps: number): boolean {
  return car.lap >= laps;
}