// The garage: car body (cars.glb) + colours. Shown to every player; looks only, physics is shared.
export interface Livery {
  name: string;
  body: "coupe" | "racer" | "muscle" | "gt" | "truck";
  paint: string;
  stripe: string;
}

export const LIVERIES: Livery[] = [
  { name: "Orange Striker", body: "gt", paint: "#ea7426", stripe: "#2c4066" },
  { name: "Teal Runner", body: "muscle", paint: "#2b9c8e", stripe: "#e9e4d8" },
  { name: "Sand Viper", body: "coupe", paint: "#e6d187", stripe: "#3a3936" },
  { name: "Blue Volt", body: "racer", paint: "#2a6cc0", stripe: "#e9e4d8" },
  { name: "Rally White", body: "coupe", paint: "#e9e5dc", stripe: "#c23b33" },
  { name: "Desert Recon", body: "truck", paint: "#b59a68", stripe: "#3a3936" },
  { name: "Crimson GT", body: "gt", paint: "#bf3530", stripe: "#ece6da" },
  { name: "Night Plum", body: "racer", paint: "#7d4a86", stripe: "#e0a63c" },
];

/** Valid livery index for anything a client sends. */
export function liveryIndex(v: unknown): number {
  return Number.isInteger(v) && (v as number) >= 0 && (v as number) < LIVERIES.length ? (v as number) : 0;
}
