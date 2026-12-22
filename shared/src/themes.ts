// What each scene does to the ground and to the things you can hit. Pure data
// shared by client and server; colours and decoration live in the client
// (render/themes.ts).
export type ThemeId = "coast" | "desert" | "snow" | "city" | "volcano" | "blossom";

export interface ThemeGround {
  /** Road height profile multiplier (1 = +-2.7 m). */
  climb: number;
  /** Hill height = (noise - base) * relief; noise averages ~0.47. */
  base: number;
  relief: number;
  /** Share of the usual trees that are kept. */
  trees: number;
  rocks: boolean;
  /** Water, ice or lava fills everything below this height. */
  water?: number;
  /** Direction in which the land drops into the sea. */
  sea?: [number, number];
  /** Arches across the road: rock, torii gates, neon. Leg offset from the road edge + leg radius. */
  arches?: { count: number; off: number; r: number };
  buttes?: number;
  buildings?: boolean;
  lamps?: boolean;
}

export type LandmarkKind = "ferris" | "hotel" | "turbine" | "watertower" | "gondola" | "crystal" | "pagoda" | "windmill" | "tower";

/** Man-made things around a track; collision shapes are shared, looks are client side. */
export interface TrackKit {
  /** Villages along the road, and houses in each. */
  villages: number;
  houses: number;
  landmarks: { kind: LandmarkKind; count: number; r: number; near: number; far: number }[];
}

export const KITS: Record<ThemeId | "alpine", TrackKit> = {
  alpine: { villages: 3, houses: 5, landmarks: [{ kind: "windmill", count: 3, r: 3.4, near: 28, far: 60 }] },
  coast: { villages: 5, houses: 6, landmarks: [{ kind: "ferris", count: 1, r: 9, near: 34, far: 60 }, { kind: "hotel", count: 7, r: 11, near: 42, far: 110 }] },
  desert: { villages: 3, houses: 5, landmarks: [{ kind: "watertower", count: 2, r: 2.6, near: 20, far: 40 }, { kind: "turbine", count: 9, r: 1.4, near: 40, far: 130 }] },
  snow: { villages: 4, houses: 5, landmarks: [{ kind: "gondola", count: 1, r: 4, near: 26, far: 50 }] },
  city: { villages: 0, houses: 0, landmarks: [{ kind: "ferris", count: 1, r: 9, near: 40, far: 90 }, { kind: "tower", count: 1, r: 8, near: 50, far: 120 }] },
  volcano: { villages: 1, houses: 4, landmarks: [{ kind: "crystal", count: 16, r: 2.6, near: 16, far: 60 }] },
  blossom: { villages: 4, houses: 5, landmarks: [{ kind: "pagoda", count: 3, r: 7, near: 30, far: 70 }] },
};

export const THEMES: Record<ThemeId, ThemeGround> = {
  coast: { climb: 1.1, base: 0.5, relief: 42, trees: 0.5, rocks: true, water: -5, sea: [0, -1] },
  desert: { climb: 1.5, base: 0.34, relief: 24, trees: 0.35, rocks: true, arches: { count: 2, off: 5.5, r: 2.6 }, buttes: 16 },
  snow: { climb: 2.2, base: 0.36, relief: 44, trees: 1, rocks: true, water: -7 },
  city: { climb: 0.7, base: 0.42, relief: 8, trees: 0.18, rocks: false, arches: { count: 4, off: 2.8, r: 0.4 }, buildings: true, lamps: true },
  volcano: { climb: 1.2, base: 0.5, relief: 44, trees: 0.3, rocks: true, water: -1.8 },
  blossom: { climb: 1.2, base: 0.42, relief: 34, trees: 0.8, rocks: true, water: -4.2, arches: { count: 4, off: 2.6, r: 0.45 } },
};
