import * as THREE from "three";
import { loadCars } from "./models.js";

let done: Promise<string[]> | null = null;

/** A small picture of every garage car (data URLs, one per livery). Rendered once. */
export function carThumbs(): Promise<string[]> {
  done ??= loadCars().then((cars) => {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setSize(320, 170, false);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x8a7a68, 2.4));
    const sun = new THREE.DirectionalLight(0xffe2bd, 3.2);
    sun.position.set(4, 6, 3);
    scene.add(sun);
    const cam = new THREE.PerspectiveCamera(30, 320 / 170, 0.1, 50);
    cam.position.set(4.2, 2.1, 4.6);
    cam.lookAt(0, 0.6, 0);
    const out = cars.map((c) => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(c.body, c.material));
      c.wheels.forEach((at, i) => {
        const w = new THREE.Mesh(c.wheel, c.material);
        w.position.copy(at);
        if (i % 2 === 0) w.rotation.y = Math.PI;
        g.add(w);
      });
      scene.add(g);
      r.render(scene, cam);
      scene.remove(g);
      return r.domElement.toDataURL("image/png");
    });
    r.dispose();
    r.forceContextLoss();
    return out;
  });
  done.catch(() => { done = null; });
  return done;
}
