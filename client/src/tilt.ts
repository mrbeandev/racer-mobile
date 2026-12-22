/**
 * Steering angle in degrees from a DeviceOrientation reading, positive = right
 * side of the screen lower. Works however the phone is held (flat, upright,
 * either landscape way round), because it uses the direction of gravity
 * instead of a single raw angle, which jumps when the phone is upright.
 */
export function tiltAngle(beta: number, gamma: number, screenAngle: number): number {
  const r = Math.PI / 180;
  const upX = -Math.cos(beta * r) * Math.sin(gamma * r);
  const upY = Math.sin(beta * r);
  const a = screenAngle * r;
  const s = -(upX * Math.cos(a) - upY * Math.sin(a));
  return Math.asin(Math.max(-1, Math.min(1, s))) / r;
}

/** Tilt angle -> steer -1..1: small dead zone, gentle around the centre, full lock at 30 degrees. */
export function tiltSteer(deg: number): number {
  const m = Math.min(1, Math.max(0, Math.abs(deg) - 2) / 28);
  return Math.sign(deg) * (0.45 * m + 0.55 * m * m);
}
