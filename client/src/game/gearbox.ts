// Simulated 6-speed gearbox shared by the HUD tachometer and the engine sound,
// so the gear you see is the gear you hear. Physics has no gears; this is
// purely presentational. Top speed is ~140 km/h (~180 km/h with nitro); the
// ratios are long like the reference HUD (164 km/h reads as 4th gear).

/** Lower speed bound (km/h) of each gear; gear 6 runs to TOP_KMH. */
const GEAR_FROM_KMH = [0, 34, 70, 108, 168, 178];
const TOP_KMH = 190;
/** Revs (x1000) right after an upshift and at the shift point. */
const RPM_AFTER_SHIFT = 2.6;
const RPM_SHIFT = 6.6;
const RPM_IDLE = 0.9;

export interface GearState {
  /** 1..6 */
  gear: number;
  /** 0..1 position within the current gear's speed band. */
  frac: number;
  /** Tachometer revs, x1000 rpm (0..8). */
  rpm: number;
}

export function gearbox(kmh: number): GearState {
  const v = Math.max(0, kmh);
  let g = 0;
  while (g < GEAR_FROM_KMH.length - 1 && v >= GEAR_FROM_KMH[g + 1]) g++;
  const lo = GEAR_FROM_KMH[g];
  const hi = g < GEAR_FROM_KMH.length - 1 ? GEAR_FROM_KMH[g + 1] : TOP_KMH;
  const frac = Math.min(1, (v - lo) / (hi - lo));
  const base = g === 0 ? RPM_IDLE : RPM_AFTER_SHIFT;
  const top = g === GEAR_FROM_KMH.length - 1 ? 7.6 : RPM_SHIFT; // top gear can run into the red
  return { gear: g + 1, frac, rpm: base + (top - base) * frac };
}
