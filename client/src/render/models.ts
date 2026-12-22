import * as THREE from "three";
import { publicUrl } from "../appVersion.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { LIVERIES } from "@racer/shared";

/**
 * Race cars (cars.glb, exported from the LowPoly_Cars pack by
 * tools/blender/export_pack.py). Material names say what each part is; every
 * livery bakes them into vertex colours, so a car is 5 draw calls (body + 4
 * wheels) sharing one material.
 */
export interface CarParts {
  body: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  /** Wheel centres: front left/right, rear left/right as seen in the file (x-, x+). */
  wheels: THREE.Vector3[];
  wheelR: number;
  material: THREE.Material;
}

function bake(root: THREE.Object3D, livery: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const L = LIVERIES[livery];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const part = (o.material as THREE.Material).name;
    c.set(part === "paint" ? L.paint : part === "stripe" ? L.stripe : `#${part.slice(2, 8)}`);
    const g = o.geometry as THREE.BufferGeometry;
    const p = g.attributes.position;
    const base = pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      col.push(c.r, c.g, c.b);
    }
    for (let i = 0; i < g.index!.count; i++) idx.push(base + g.index!.getX(i));
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  out.computeVertexNormals(); // for the shadow bias; the material shades flat
  return out;
}

let lib: Promise<CarParts[]> | null = null;

/** One entry per livery. Loaded once and shared by every view. */
export function loadCars(): Promise<CarParts[]> {
  lib ??= new GLTFLoader().loadAsync(publicUrl("/models/cars/cars.glb")).then((gltf) => {
    const node = (n: string) => gltf.scene.getObjectByName(n)!;
    const material = new THREE.MeshPhongMaterial({
      vertexColors: true, flatShading: true, specular: 0x3a332a, shininess: 40, side: THREE.DoubleSide,
    });
    return LIVERIES.map((L, i) => {
      const wheels = [0, 1, 2, 3].map((k) => node(`${L.body}_w${k}`).position.clone());
      return { body: bake(node(`${L.body}_body`), i), wheel: bake(node(`${L.body}_w0`), i), wheels, wheelR: wheels[0].y, material };
    });
  });
  lib.catch(() => { lib = null; }); // allow a retry
  return lib;
}
