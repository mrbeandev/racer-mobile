// How each scene looks: light, colours and decoration. What it does to the
// ground and to obstacles is shared with the server (shared/src/themes.ts).
import type { ThemeId } from "@racer/shared";
import type { LookPreset } from "./look.js";

export type TreeKind = "pine" | "snowpine" | "palm" | "cactus" | "dead" | "cherry" | "round";

export interface ParticleSpec {
  count: number;
  color: string;
  /** Diameter in metres. */
  size: number;
  /** Drift, m/s. */
  vel: [number, number, number];
  sway: number;
  glow?: boolean;
}

export interface SceneStyle {
  look: LookPreset;
  tree: TreeKind;
  /** Mountain height multiplier (0 = none). */
  mountains: number;
  /** Ground colour just above the water line. */
  shore?: { color: string; height: number };
  water?: { color: string; emissive?: string; waves: number; shininess: number };
  particles?: ParticleSpec;
  stars?: boolean;
  aurora?: boolean;
  /** One big cone on the horizon. */
  peak?: "volcano" | "snowcap";
  balloons?: number;
  seaside?: boolean;
  arch?: "rock" | "torii" | "neon";
  /** Pools of light in front of the cars. */
  headlights?: boolean;
}

const base = { renderer: { toneMapping: "None", exposure: 1, shadows: true }, trueMountains: true } as const;

export const SCENES: Record<ThemeId, SceneStyle> = {
  coast: {
    tree: "palm",
    mountains: 0.45,
    shore: { color: "#ecd6a0", height: 4 },
    water: { color: "#2fa9b8", waves: 0.5, shininess: 90 },
    seaside: true,
    look: {
      ...base, name: "Palm Coast",
      sun: { color: "#fff0d2", intensity: 3.5, azimuth: -62, elevation: 44 },
      hemi: { sky: "#d2ebff", ground: "#e8d3a8", intensity: 1.9 },
      fog: { color: "#d3ebee", near: 260, far: 2200 },
      terrain: { nearStrength: 0.45, terrainNoise: 0.05 },
      palette: {
        skyTop: "#58aedb", skyMid: "#9ad4e8", skyHorizon: "#e4f3ec", cloudLit: "#ffffff", cloudShade: "#cfe0ea",
        mtnLit: "#8fae8c", mtnShade: "#6c8f8a", mtnFar: "#a9ccd4", terrSun: "#94ae4a", terrShade: "#5f8440", terrFar: "#93ad6c", terrNear: "#d9c184",
        treeLit: "#6fa044", treeShade: "#3f7538", trunk: "#94704c", rockA: "#a99a88", rockB: "#b8a893", grass: "#86a544",
        road: "#6a666a", roadWorn: "#5f5b60", line: "#f5f1e6", shoulder: "#dcc48c", curbRed: "#ef6a4c", curbWhite: "#f6f1e6", rail: "#e9e3d6", railPost: "#b9b1a2",
      },
    },
  },
  desert: {
    tree: "cactus",
    mountains: 0.4,
    arch: "rock",
    balloons: 8,
    particles: { count: 260, color: "#f3c48e", size: 0.09, vel: [5, 0.1, 2], sway: 0.5 },
    look: {
      ...base, name: "Red Mesa",
      sun: { color: "#ffc88e", intensity: 4.8, azimuth: -132, elevation: 27 },
      hemi: { sky: "#e8cfcb", ground: "#cc8c5c", intensity: 1.9 },
      fog: { color: "#f3bd8c", near: 150, far: 1700 },
      terrain: { nearStrength: 0.4, terrainNoise: 0.05 },
      palette: {
        skyTop: "#79a9bc", skyMid: "#edcba2", skyHorizon: "#ffcb8e", cloudLit: "#ffe9cf", cloudShade: "#e0ac8c",
        mtnLit: "#bd6b48", mtnShade: "#8f4c40", mtnFar: "#dc9c74", terrSun: "#d08c50", terrShade: "#a75f3a", terrFar: "#cf8e5e", terrNear: "#dca265",
        treeLit: "#7d9648", treeShade: "#55753a", trunk: "#6f7b3e", rockA: "#b5623e", rockB: "#c67a4c", grass: "#b59a4a",
        road: "#6b5a55", roadWorn: "#5d4d49", line: "#f4e4c4", shoulder: "#cf955c", curbRed: "#c4452f", curbWhite: "#f2e0c4", rail: "#8b5c3c", railPost: "#6d452e",
      },
    },
  },
  snow: {
    tree: "snowpine",
    mountains: 1.25,
    shore: { color: "#a9cfe6", height: 2 },
    water: { color: "#8cc4e4", waves: 0, shininess: 140 },
    aurora: true,
    stars: true,
    particles: { count: 1100, color: "#ffffff", size: 0.085, vel: [1.2, -2.2, 0.6], sway: 0.9 },
    look: {
      ...base, name: "Frostbite",
      sun: { color: "#ffd2b8", intensity: 3.4, azimuth: -118, elevation: 17 },
      hemi: { sky: "#a8c2f2", ground: "#c8d2ec", intensity: 2.3 },
      fog: { color: "#bcc0de", near: 130, far: 1600 },
      terrain: { nearStrength: 0.2, terrainNoise: 0.03 },
      palette: {
        skyTop: "#22386c", skyMid: "#6d82bc", skyHorizon: "#f2c0b2", cloudLit: "#f0d3d4", cloudShade: "#8e98c4",
        mtnLit: "#f2ece8", mtnShade: "#8395c0", mtnFar: "#b9bfde", terrSun: "#eef1f8", terrShade: "#b3c3e2", terrFar: "#ccd5ea", terrNear: "#dfe6f3",
        treeLit: "#4d7a62", treeShade: "#2c5450", trunk: "#5b4238", rockA: "#8a90a6", rockB: "#a3a8ba", grass: "#c6d2e4",
        road: "#5d6478", roadWorn: "#6d7488", line: "#f7f8fb", shoulder: "#d4dcec", curbRed: "#d2443f", curbWhite: "#f4f5f9", rail: "#7a5a48", railPost: "#5c4338",
      },
    },
  },
  city: {
    tree: "round",
    mountains: 0,
    arch: "neon",
    stars: true,
    headlights: true,
    look: {
      ...base, name: "Neon Nights",
      sun: { color: "#a8b4f4", intensity: 2, azimuth: -124, elevation: 42 },
      hemi: { sky: "#9a9ede", ground: "#6a5088", intensity: 2.7 },
      fog: { color: "#33204f", near: 50, far: 900 },
      terrain: { nearStrength: 0.5, terrainNoise: 0.03 },
      palette: {
        skyTop: "#0b0d26", skyMid: "#281c4e", skyHorizon: "#83407e", cloudLit: "#4a3a72", cloudShade: "#241d44",
        mtnLit: "#2c2450", mtnShade: "#1c1838", mtnFar: "#33204f", terrSun: "#3c4660", terrShade: "#2c3450", terrFar: "#2c2648", terrNear: "#4a5068",
        treeLit: "#3f8a78", treeShade: "#235a5c", trunk: "#4a3c4c", rockA: "#555a70", rockB: "#666a80", grass: "#3e6a62",
        road: "#62647a", roadWorn: "#50526a", line: "#58e6ff", shoulder: "#5a5c70", curbRed: "#ff3f9a", curbWhite: "#dfe4ff", rail: "#8a90b8", railPost: "#5a5e80",
      },
    },
  },
  volcano: {
    tree: "dead",
    mountains: 0.8,
    shore: { color: "#d8541c", height: 1.8 },
    water: { color: "#ff7a1c", emissive: "#ff5608", waves: 0.35, shininess: 10 },
    peak: "volcano",
    stars: true,
    headlights: true,
    particles: { count: 420, color: "#ff9a3c", size: 0.1, vel: [0.8, 1.5, 0.4], sway: 1.1, glow: true },
    look: {
      ...base, name: "Ember Crater",
      sun: { color: "#ffa878", intensity: 4.4, azimuth: -128, elevation: 24 },
      hemi: { sky: "#d8b4b4", ground: "#d06a40", intensity: 3.3 },
      fog: { color: "#a8502f", near: 90, far: 1500 },
      terrain: { nearStrength: 0.4, terrainNoise: 0.05 },
      palette: {
        skyTop: "#34203a", skyMid: "#8a3c38", skyHorizon: "#ff8238", cloudLit: "#c46a4c", cloudShade: "#5a343c",
        mtnLit: "#6a4440", mtnShade: "#3c2a30", mtnFar: "#7a4038", terrSun: "#84685c", terrShade: "#55434a", terrFar: "#7c5048", terrNear: "#8c7062",
        treeLit: "#8c3a24", treeShade: "#4a2a24", trunk: "#2c2424", rockA: "#40383c", rockB: "#554a4a", grass: "#7a4a30",
        road: "#6a6268", roadWorn: "#565056", line: "#ffd9a0", shoulder: "#6e564a", curbRed: "#e8501c", curbWhite: "#e4d2bc", rail: "#6a5450", railPost: "#4a3a3a",
      },
    },
  },
  blossom: {
    tree: "cherry",
    mountains: 0.7,
    shore: { color: "#b9b27e", height: 1 },
    water: { color: "#5fa9b4", waves: 0.12, shininess: 110 },
    peak: "snowcap",
    arch: "torii",
    particles: { count: 520, color: "#ffc4d6", size: 0.13, vel: [1.6, -0.9, 0.7], sway: 1.4 },
    look: {
      ...base, name: "Blossom Valley",
      sun: { color: "#ffeeda", intensity: 3.6, azimuth: -118, elevation: 36 },
      hemi: { sky: "#dcdfff", ground: "#dccaa8", intensity: 1.9 },
      fog: { color: "#f4dfe4", near: 200, far: 2000 },
      terrain: { nearStrength: 0.35, terrainNoise: 0.05 },
      palette: {
        skyTop: "#93c0e6", skyMid: "#d4def2", skyHorizon: "#fce2de", cloudLit: "#fff6f4", cloudShade: "#e2cad6",
        mtnLit: "#a9b78c", mtnShade: "#7f9a92", mtnFar: "#d2cbd8", terrSun: "#97b450", terrShade: "#648a40", terrFar: "#a0b276", terrNear: "#acc060",
        treeLit: "#ffb4c8", treeShade: "#e2829f", trunk: "#5e443e", rockA: "#90908e", rockB: "#a5a29c", grass: "#86a84a",
        road: "#67636a", roadWorn: "#5b575e", line: "#f7efe6", shoulder: "#c4ae84", curbRed: "#d8473c", curbWhite: "#f5ece4", rail: "#b63d2c", railPost: "#8a2c22",
      },
    },
  },
};
