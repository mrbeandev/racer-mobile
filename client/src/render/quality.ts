// Graphics quality: device detection, presets, and runtime adaptation.
//
// Preference (localStorage "racer-quality", or ?quality= in the URL):
//   auto   -> detect a starting level from the device, then adapt render
//             resolution (and shadows as a last resort) to the measured FPS;
//   high / medium / low -> fixed, no adaptation.
//
// The biggest costs on phones/tablets are fill rate (devicePixelRatio 2-3 on
// a large screen = millions of pixels per frame, plus MSAA) and the shadow
// map pass, so the presets mainly cap drawn pixels and shadow resolution.
export type QualityLevel = "high" | "medium" | "low";
export type QualityPref = "auto" | QualityLevel;

export interface QualitySettings {
  level: QualityLevel;
  /** Upper bound for renderer pixel ratio. */
  maxPixelRatio: number;
  /** Max drawn pixels (drawing-buffer width x height) per frame. */
  pixelBudget: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** Fraction of grass tufts drawn (decorative only; trees/rocks are collision objects and always drawn). */
  grass: number;
  /** Terrain mesh detail (world.ts terrainDetail). */
  terrain: number;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualitySettings> = {
  high: { level: "high", maxPixelRatio: 2, pixelBudget: 4_200_000, antialias: true, shadows: true, shadowMapSize: 4096, grass: 1, terrain: 1 },
  medium: { level: "medium", maxPixelRatio: 1.25, pixelBudget: 1_400_000, antialias: false, shadows: true, shadowMapSize: 1024, grass: 0.4, terrain: 0.71 },
  low: { level: "low", maxPixelRatio: 1, pixelBudget: 800_000, antialias: false, shadows: false, shadowMapSize: 1024, grass: 0, terrain: 0.5 },
};

const LS_KEY = "racer-quality";

export function qualityPref(): QualityPref {
  const fromUrl = new URLSearchParams(location.search).get("quality");
  const v = fromUrl ?? (() => {
    try { return localStorage.getItem(LS_KEY); } catch { return null; }
  })();
  return v === "high" || v === "medium" || v === "low" ? v : "auto";
}

export function saveQualityPref(p: QualityPref): void {
  try { localStorage.setItem(LS_KEY, p); } catch { /* private mode */ }
}

export interface DeviceInfo {
  mobile: boolean;
  memoryGB: number | null;
  cores: number | null;
  gpu: string;
  softwareGpu: boolean;
  screen: string;
  dpr: number;
}

let cachedInfo: DeviceInfo | null = null;

/** What we can learn about the device (deviceMemory is Chrome-only; null elsewhere). */
export function deviceInfo(): DeviceInfo {
  if (cachedInfo) return cachedInfo;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const ua = navigator.userAgent;
  const coarse = matchMedia("(pointer: coarse)").matches;
  // iPadOS reports a desktop Mac UA; touch points give it away
  const mobile = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua) || (navigator.maxTouchPoints > 1 && coarse);
  let gpu = "";
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGLRenderingContext | null;
    if (gl) {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch { /* no WebGL info */ }
  cachedInfo = {
    mobile,
    memoryGB: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
    cores: navigator.hardwareConcurrency || null,
    gpu,
    softwareGpu: /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu),
    screen: `${screen.width}x${screen.height}`,
    dpr: window.devicePixelRatio || 1,
  };
  return cachedInfo;
}

/** Starting level for "auto". */
export function detectLevel(info = deviceInfo()): QualityLevel {
  if (info.softwareGpu) return "low";
  const mem = info.memoryGB;
  const cores = info.cores ?? 4;
  const weakMobileGpu = /Mali-(4|T[678])|Adreno \(TM\) [3-5]\d\d|PowerVR SGX|PowerVR Rogue G/i.test(info.gpu);
  if (info.mobile) {
    if (weakMobileGpu || (mem !== null && mem <= 3) || cores <= 4) return "low";
    return "medium"; // even strong phones/tablets: high-DPR screens are fill-rate bound
  }
  if (mem !== null && mem <= 4) return "medium";
  return "high";
}

export function resolveQuality(pref = qualityPref()): QualitySettings {
  return QUALITY_PRESETS[pref === "auto" ? detectLevel() : pref];
}

/** Pixel ratio that keeps the drawing buffer within the preset's pixel budget. */
export function pixelRatioFor(q: QualitySettings, cssW: number, cssH: number): number {
  const byBudget = Math.sqrt(q.pixelBudget / Math.max(1, cssW * cssH));
  return Math.max(0.5, Math.min(q.maxPixelRatio, window.devicePixelRatio || 1, byBudget));
}

/**
 * FPS-driven resolution scaler. Changing resolution is visible, so it only
 * reacts to a lasting problem: two slow 2 s windows in a row lower it, ten
 * good ones raise it, and once a raise turns out too much it stays down.
 * Single stalls (tab switch, garbage collection) are not counted at all.
 */
export class AdaptiveQuality {
  scale = 1;
  fps = 60;
  shadowsDisabled = false;
  /** Suspend adaptation (performance test running). */
  paused = false;
  private frames = 0;
  private time = 0;
  private last = 0;
  private slow = 0;
  private good = 0;
  private raised = false;
  private settled = false;

  constructor(
    private readonly enabled: boolean,
    private readonly apply: (scale: number) => void,
    private readonly dropShadows: () => void
  ) {}

  /** Call once per rendered frame. */
  frame(now: number): void {
    const dt = now - this.last;
    this.last = now;
    if (dt > 250) return;
    this.frames++;
    this.time += dt;
    if (this.time < 2000) return;
    this.fps = (this.frames * 1000) / this.time;
    this.frames = this.time = 0;
    if (!this.enabled || this.paused) return;
    this.slow = this.fps < 48 ? this.slow + 1 : 0;
    this.good = this.fps > 57 ? this.good + 1 : 0;
    if (this.slow >= 2) {
      this.slow = 0;
      if (this.raised) this.settled = true;
      if (this.scale <= 0.72 && !this.shadowsDisabled) {
        this.shadowsDisabled = true;
        this.dropShadows();
      } else if (this.scale > 0.5) this.set(Math.max(0.5, this.scale * 0.85));
    } else if (this.good >= 10 && this.scale < 1 && !this.settled) {
      this.good = 0;
      this.raised = true;
      this.set(Math.min(1, this.scale / 0.85));
    }
  }

  private set(scale: number): void {
    this.scale = scale;
    this.apply(scale);
  }
}
