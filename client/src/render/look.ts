// Lighting/atmosphere "looks": presets in the world-tuner snapshot format
// (docs/research/lighting-presets.json). Preset 0 is the user's own setup.
import * as THREE from "three";
import type { WorldPalette, WorldTune } from "./worldTune.js";
import { getTrack } from "@racer/shared";
import { SCENES } from "./themes.js";
import presetsJson from "./lightingPresets.json";

export interface LookPreset {
  name: string;
  description?: string;
  renderer?: { toneMapping?: string; exposure?: number; shadows?: boolean };
  sun?: { color: string; intensity: number; azimuth: number; elevation: number };
  hemi?: { sky: string; ground: string; intensity: number };
  fog?: { color: string; near: number; far: number };
  terrain?: { nearStrength: number; terrainNoise: number };
  palette?: Partial<WorldPalette>;
  /** Use the mountain palette colours as they are (no counter to the classic orange sun). */
  trueMountains?: boolean;
}

export const LOOK_PRESETS = presetsJson as LookPreset[];

/** Every map has its own light; plain alpine tracks share the first preset. */
export function lookFor(trackId: string): LookPreset {
  const theme = getTrack(trackId).theme;
  return theme ? SCENES[theme].look : LOOK_PRESETS[0];
}

export const TONE_MAPPINGS: Record<string, THREE.ToneMapping> = {
  None: THREE.NoToneMapping,
  Linear: THREE.LinearToneMapping,
  Reinhard: THREE.ReinhardToneMapping,
  Cineon: THREE.CineonToneMapping,
  ACESFilmic: THREE.ACESFilmicToneMapping,
  AgX: THREE.AgXToneMapping,
  Neutral: THREE.NeutralToneMapping,
};

/** Apply a look to the live scene. Missing parts are left unchanged. */
export function applyLook(
  cfg: LookPreset,
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  tune: WorldTune | undefined,
  /** Graphics quality cap: a look can turn shadows off but never on past this. */
  allowShadows = true
): void {
  if (cfg.renderer) {
    const tm = cfg.renderer.toneMapping;
    if (tm && tm in TONE_MAPPINGS) renderer.toneMapping = TONE_MAPPINGS[tm];
    if (typeof cfg.renderer.exposure === "number") renderer.toneMappingExposure = cfg.renderer.exposure;
    if (typeof cfg.renderer.shadows === "boolean") renderer.shadowMap.enabled = cfg.renderer.shadows && allowShadows;
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
    });
  }
  if (tune && cfg.sun) {
    tune.sun.color.set(cfg.sun.color);
    tune.sun.intensity = cfg.sun.intensity;
  }
  if (tune && cfg.hemi) {
    tune.hemi.color.set(cfg.hemi.sky);
    tune.hemi.groundColor.set(cfg.hemi.ground);
    tune.hemi.intensity = cfg.hemi.intensity;
  }
  const fog = scene.fog as THREE.Fog | null;
  if (fog && cfg.fog) {
    fog.color.set(cfg.fog.color);
    fog.near = cfg.fog.near;
    fog.far = cfg.fog.far;
  }
  if (tune) tune.trueMountains = !!cfg.trueMountains;
  if (tune && cfg.trueMountains && cfg.fog) tune.haze.set(cfg.fog.color);
  if (tune && cfg.palette) tune.setPalette(cfg.palette);
  if (tune && cfg.sun) tune.setSunAngles(cfg.sun.azimuth, cfg.sun.elevation); // reshade with the final palette
  if (tune && cfg.terrain) {
    tune.nearStrength = cfg.terrain.nearStrength;
    tune.terrainNoise = cfg.terrain.terrainNoise;
    tune.recolorTerrain();
  }
}
