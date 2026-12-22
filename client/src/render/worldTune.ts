// Live-tuning contract between world.ts (implements) and ui/tuner.ts (UI).
// Exposed as world.userData.tune (and window.__worldTune).
import type * as THREE from "three";

/** Every world colour the tuner can change. Values are "#rrggbb". */
export interface WorldPalette {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  cloudLit: string;
  cloudShade: string;
  mtnLit: string;
  mtnShade: string;
  mtnFar: string;
  terrSun: string; // sun-facing grass slopes
  terrShade: string; // slopes facing away from the sun
  terrFar: string; // distant terrain tint
  terrNear: string; // grass band beside the road
  treeLit: string;
  treeShade: string;
  trunk: string;
  rockA: string;
  rockB: string;
  grass: string; // grass tufts
  road: string;
  roadWorn: string;
  line: string; // white edge lines
  shoulder: string; // dirt strip outside the curbs
  curbRed: string;
  curbWhite: string;
  rail: string;
  railPost: string;
}

export interface WorldTune {
  /** Current palette (live object; read-only — use setPalette to change). */
  readonly palette: WorldPalette;
  /** Recolour the live world. Only the provided keys change. */
  setPalette(p: Partial<WorldPalette>): void;
  /** Mountains take mtnLit/mtnShade/mtnFar directly. */
  trueMountains: boolean;
  /** Colour distant ground fades to. */
  readonly haze: THREE.Color;
  /** Mix strength of terrNear beside the road, 0..1. */
  nearStrength: number;
  /** Per-vertex terrain brightness noise amplitude, 0..0.2. */
  terrainNoise: number;
  /** Re-run terrain colouring after changing nearStrength/terrainNoise. */
  recolorTerrain(): void;
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  /** Sun direction in degrees: azimuth 0 = +x, 90 = +z; elevation above horizon. */
  getSunAngles(): { azimuth: number; elevation: number };
  setSunAngles(azimuth: number, elevation: number): void;
  /** Centre the shadow area on a point (follows the player). */
  focusShadows(x: number, z: number): void;
}
