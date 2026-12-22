import * as THREE from "three";

/**
 * Subtle procedural grain textures (canvas-generated, zero asset weight).
 * The art direction is flat low-poly color; a faint grain stops large flat
 * areas from looking like plastic. Values hover just under white so the map
 * only darkens slightly — it never shifts the authored hue.
 */

function mulberry(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cache = new Map<string, THREE.Texture>();

/**
 * @param size     canvas resolution; smaller + bigger repeat = softer patches
 * @param contrast max darkening per pixel (0..1), keep <= 0.06 for subtlety
 * @param repeat   tiling of the grain over the surface UVs
 */
export function subtleGrain(
  seed = 1,
  size = 128,
  contrast = 0.05,
  repeat: [number, number] = [1, 1]
): THREE.Texture {
  const key = `grain:${seed}:${size}:${contrast}:${repeat[0]}x${repeat[1]}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const rnd = mulberry(seed);
  for (let i = 0; i < size * size; i++) {
    const v = 255 * (1 - contrast * rnd());
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}