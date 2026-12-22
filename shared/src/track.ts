// Track definitions shared by server (physics/checkpoints) and client (mesh).
import { generateProcTrack, isProcTrack } from "./trackgen.js";
import type { ThemeId } from "./themes.js";

export interface TrackDef {
  id: string;
  name: string;
  /** Closed loop control points [x, z] in meters. */
  points: [number, number][];
  /** Half width of the road in meters. */
  halfWidth: number;
  /** Number of checkpoints around the loop (including start/finish at index 0). */
  checkpoints: number;
  /** Grid start positions [x, z, heading] — populated from spline at load. */
  laps: number;
  /** Scene; plain alpine meadows without one. */
  theme?: ThemeId;
  /** Road height at every control point, m (default: gentle waves). */
  heights?: number[];
  /** Jump ramps: lip height in m; each goes on the best free straight. */
  ramps?: number[];
  /** Bridges, from/to in control-point units. */
  bridges?: [number, number][];
  /** One line for the map picker. */
  about?: string;
  /** Placement seed (default: the number in the id). */
  seed?: number;
}

export const TRACKS: TrackDef[] = [
  {
    id: "sunset-ridge",
    heights: [2, 3, 6, 10, 13, 13, 12, 9, 6, 5, 4, 2],
    ramps: [1.3],
    about: "Quick alpine loop with one big crest jump",
    name: "Sunset Ridge",
    // A fun closed circuit with a couple of kinks.
    points: [[0, 0], [60, -8], [110, 10], [140, 55], [130, 104], [92, 132], [47, 140], [2, 148], [-43, 156], [-88, 136], [-100, 80], [-62, 25]],
    halfWidth: 7,
    checkpoints: 12,
    laps: 3,
  },
  {
    id: "palm-coast",
    heights: [2, 4, 6, 4, 2.5, 5, 10, 14, 13, 9, 8, 9, 10, 9, 7, 9, 8, 5, 3, 2],
    ramps: [1.5, 1.3],
    bridges: [[1.1, 3.2]],
    about: "Sea bridge, beach town and hill jumps",
    name: "Palm Coast",
    theme: "coast",
    seed: 21,
    points: [[0, 0], [70, -6], [140, 8], [200, -14], [262, 10], [286, 70], [250, 122], [190, 110], [140, 140], [150, 200], [104, 250], [50, 246], [-4, 242], [-58, 238], [-112, 212], [-140, 160], [-146, 104], [-152, 48], [-104, 10], [-50, 2]],
    halfWidth: 8,
    checkpoints: 12,
    laps: 3,
  },
  {
    id: "red-mesa",
    heights: [2, 2, 5, 10, 16, 20, 19, 14, 11, 16, 22, 24, 20, 16, 15, 14, 11, 7, 4, 2],
    ramps: [1.7, 1.5],
    bridges: [[10.3, 11.9]],
    about: "Mesa climbs, a canyon bridge and long jumps",
    name: "Red Mesa Run",
    theme: "desert",
    seed: 33,
    points: [[0, 0], [80, 0], [160, -10], [226, 24], [232, 92], [178, 126], [116, 104], [70, 132], [92, 196], [160, 214], [176, 276], [116, 316], [44, 308], [-10, 262], [-30, 206], [-50, 150], [-70, 94], [-90, 38], [-76, -6], [-36, -8]],
    halfWidth: 8,
    checkpoints: 12,
    laps: 3,
  },
  {
    id: "frostbite",
    heights: [2, 4, 9, 13, 16, 21, 26, 24, 20, 15, 12, 16, 19, 17, 13, 11, 10, 8, 6, 4, 2],
    ramps: [1.3, 1.4],
    bridges: [[12.1, 13.9]],
    about: "Up the mountain, over the frozen gorge",
    name: "Frostbite Pass",
    theme: "snow",
    seed: 45,
    points: [[0, 0], [64, 0], [128, 0], [178, 20], [172, 80], [104, 92], [44, 84], [10, 126], [46, 170], [112, 162], [172, 182], [176, 244], [118, 272], [46, 256], [-30, 262], [-86, 226], [-98, 170], [-104, 118], [-110, 66], [-90, 18], [-46, 0]],
    halfWidth: 7.5,
    checkpoints: 12,
    laps: 3,
  },
  {
    id: "neon-nights",
    heights: [1, 1, 1, 2, 5, 9, 11, 10, 7, 4, 2, 2, 3, 4, 6, 8, 8, 4, 2, 1],
    ramps: [1.6, 1.4, 1.3],
    about: "Flat-out city streets with three ramps",
    name: "Neon Nights",
    theme: "city",
    seed: 57,
    points: [[0, 0], [80, 0], [160, 0], [200, 20], [214, 60], [214, 120], [196, 158], [150, 172], [90, 172], [66, 196], [64, 240], [40, 272], [-10, 280], [-80, 280], [-116, 262], [-130, 220], [-130, 140], [-130, 60], [-110, 16], [-60, 0]],
    halfWidth: 8,
    checkpoints: 12,
    laps: 3,
  },
  {
    id: "ember-crater",
    heights: [2, 5, 9, 14, 18, 15, 10, 6, 5, 8, 13, 17, 16, 13, 14, 12, 8, 5, 3],
    ramps: [1.6, 1.4],
    bridges: [[12.2, 13.8]],
    about: "Lava bridge and leaps on the crater rim",
    name: "Ember Crater",
    theme: "volcano",
    seed: 69,
    points: [[0, 0], [76, -22], [150, -10], [212, 34], [244, 100], [226, 168], [164, 196], [110, 160], [60, 116], [4, 128], [-4, 190], [48, 236], [40, 296], [-34, 310], [-104, 268], [-142, 196], [-136, 114], [-104, 40], [-54, 6]],
    halfWidth: 7.5,
    checkpoints: 12,
    laps: 3,
  },
  {
    id: "blossom-valley",
    heights: [2, 3, 4, 4, 8, 12, 11, 8, 6, 9, 13, 14, 13, 11, 9, 8, 8, 6, 4, 3, 2],
    ramps: [1.3, 1.2],
    bridges: [[1.1, 2.9]],
    about: "Red bridge, temples and petal hills",
    name: "Blossom Valley",
    theme: "blossom",
    seed: 81,
    points: [[0, 0], [60, 10], [116, -14], [176, -8], [216, 40], [196, 98], [140, 112], [124, 164], [168, 210], [150, 268], [84, 284], [30, 276], [-24, 268], [-78, 260], [-128, 234], [-148, 186], [-146, 132], [-144, 78], [-132, 26], [-92, 2], [-45, -2]],
    halfWidth: 7.5,
    checkpoints: 12,
    laps: 3,
  },
];

export function getTrack(id: string): TrackDef {
  if (isProcTrack(id)) return generateProcTrack(id);
  return TRACKS.find((t) => t.id === id) ?? TRACKS[0];
}

/** Smooth height along the loop from the control-point heights. */
export function sampleHeights(h: number[], samplesPerSegment = 24): number[] {
  const n = h.length;
  return h.flatMap((b, i) => {
    const a = h[(i - 1 + n) % n], c = h[(i + 1) % n], d = h[(i + 2) % n];
    // monotone cubic: no humps or dips the numbers don't have
    const slope = (p: number, q: number, r: number) => ((q - p) * (r - q) <= 0 ? 0 : (2 * (q - p) * (r - q)) / (r - p));
    const m0 = slope(a, b, c), m1 = slope(b, c, d);
    return Array.from({ length: samplesPerSegment }, (_, j) => {
      const t = j / samplesPerSegment, u = 1 - t;
      return b * (1 + 2 * t) * u * u + m0 * t * u * u + c * t * t * (3 - 2 * t) - m1 * t * t * u;
    });
  });
}

/** Catmull-Rom sampling of a closed loop. */
export function sampleTrack(def: TrackDef, samplesPerSegment = 24): [number, number][] {
  const pts = def.points;
  const n = pts.length;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let j = 0; j < samplesPerSegment; j++) {
      const t = j / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const z =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, z]);
    }
  }
  return out;
}