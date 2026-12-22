/** Player preferences that aren't tied to one screen. Saved on this device, applied live. */
export interface Settings {
  /** 0..1 */
  musicVolume: number;
  effectsVolume: number;
  camera: "close" | "normal" | "far";
  steering: "soft" | "normal" | "quick";
  buttons: "small" | "normal" | "large";
  units: "kmh" | "mph";
  vibration: boolean;
}

const KEY = "racer-settings";
const DEFAULTS: Settings = {
  musicVolume: 0.8, effectsVolume: 1, camera: "normal", steering: "normal", buttons: "normal", units: "kmh", vibration: true,
};

export const settings: Settings = { ...DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
  // a value of the wrong type (old or edited data) falls back to the default
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[])
    if (typeof saved[k] === typeof DEFAULTS[k]) (settings as unknown as Record<string, unknown>)[k] = saved[k];
} catch { /* private mode, or not in a browser */ }

const listeners: (() => void)[] = [];
export const onSettings = (f: () => void): void => void listeners.push(f);

export function changeSettings(p: Partial<Settings>): void {
  Object.assign(settings, p);
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  for (const f of listeners) f();
}

export const resetSettings = (): void => changeSettings(DEFAULTS);

/** How fast key / button steering builds up. */
export const steerRate = (): number => ({ soft: 0.6, normal: 1, quick: 1.6 })[settings.steering] ?? 1;
/** Chase camera distance factor. */
export const cameraDistance = (): number => ({ close: 0.78, normal: 1, far: 1.35 })[settings.camera] ?? 1;
/** On-screen button size, limited to what fits beside the speedometer. */
export function buttonScale(): number {
  const s = { small: 0.85, normal: 1, large: 1.2 }[settings.buttons] ?? 1;
  return Math.max(0.7, Math.min(s, (window.innerWidth - 175) / 516));
}
