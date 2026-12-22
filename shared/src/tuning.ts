// Arcade physics tuning — one place for game feel.

export const PHYSICS = {
  /** m/s^2 at full throttle. */
  engineAccel: 14,
  /** Top speed m/s (~140 km/h). */
  maxSpeed: 39,
  /** Brake deceleration m/s^2. */
  brakeDecel: 22,
  /** Reverse acceleration m/s^2 (brake/back key held at a stop). */
  reverseAccel: 8,
  /** Max reverse speed m/s (~36 km/h). */
  maxReverseSpeed: 10,
  /** Rolling friction (proportional drag) 1/s. */
  drag: 0.35,
  /** Constant drag m/s^2. */
  rollingFriction: 1.2,
  /** Max yaw rate rad/s at low speed. */
  steerRate: 2.4,
  /** Speed at which steering saturates. */
  steerSatSpeed: 12,
  /** Yaw-rate falloff per m/s above steerSatSpeed (keeps partial steer usable at speed). */
  steerSpeedFalloff: 0.03,
  /** Extra yaw when handbraking (drift). */
  handbrakeYawBoost: 1.6,
  /** Lateral grip: fraction of lateral velocity killed per second. */
  grip: 6,
  /** Drag multiplier when off track. */
  offTrackDragMul: 3,
  offTrackMaxSpeedMul: 0.55,
  /** Max distance a car may move in one tick (anti-teleport), meters. */
  maxStepPerTick: 2.2,
  /** Fall acceleration m/s^2 (stronger than real: short, punchy jumps). */
  gravity: 21,
  /** Speed lost/gained per unit of slope, m/s^2. */
  slopePull: 10,
  /** Above this height (m) the wheels have no grip. */
  airborneAt: 0.12,
  /** Steering left in the air. */
  airSteer: 0.3,
  /** Nitro meter charged per second of flight. */
  nitroAirChargePerSec: 0.3,
  /** Tolerance (m) for passing a checkpoint gate. */
  checkpointRadius: 14,
  /** Nitro meter drained per second while boosting (full tank ~3.3s). */
  nitroDrainPerSec: 0.3,
  /** Nitro meter passively regenerated per second when not boosting. */
  nitroRegenPerSec: 0.05,
  /** Nitro meter charged per second while handbraking above ~8 m/s (drift reward). */
  nitroDriftChargePerSec: 0.18,
  /** Engine acceleration multiplier while boosting. */
  nitroAccelMul: 1.9,
  /** Top speed multiplier while boosting. */
  nitroMaxSpeedMul: 1.28,
};