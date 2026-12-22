// Full-screen preview harness for client/src/render/world.ts on the CLASSIC
// track (sunset-ridge). Default view: low chase camera looking down-track,
// reference-style framing (~38 deg FOV), slowly cruising the loop.
// Query params:
//   ?view=over   overhead debug view
//   ?t=0..1     start position along the loop
//   ?park=1     freeze the camera at the start position
import * as THREE from "three";
import { getTrack, sampleTrack } from "@racer/shared";
import { buildWorld, createWorldFog } from "./render/world.js";

const params = new URLSearchParams(location.search);
const view = params.get("view") ?? "chase";
const tFrac = Number(params.get("t") ?? "0") || 0;
const parked = params.has("park");

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = !params.has("noshadow");
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = createWorldFog();
scene.background = new THREE.Color(0xf2d8b6);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.5,
  2600
);

const def = getTrack("sunset-ridge");
const pts = sampleTrack(def, 24);
const world = buildWorld({
  points: pts,
  halfWidth: def.halfWidth,
  seed: 7,
});
scene.add(world);

const heightAt =
  (world.userData.heightAt as ((x: number, z: number) => number) | undefined) ??
  (() => 0);

let cx = 0;
let cz = 0;
for (const [x, z] of pts) {
  cx += x;
  cz += z;
}
cx /= pts.length;
cz /= pts.length;

if (view === "over") {
  camera.fov = 50;
  camera.position.set(cx, 560, cz + 6);
  camera.lookAt(cx, 0, cz);
}
camera.updateProjectionMatrix();

// chase-camera state (float index along the sampled loop)
const n = pts.length;
let s = ((tFrac % 1) + 1) % 1 * n;
const camPos = new THREE.Vector3();
const lookAt = new THREE.Vector3();
let init = false;

function updateChase(dt: number): void {
  if (!parked) s = (s + dt * 2.4) % n;
  const i = Math.floor(s) % n;
  const [x, z] = pts[i];
  const [ax, az] = pts[(i + 16) % n];
  const dx = ax - x;
  const dz = az - z;
  const len = Math.hypot(dx, dz) || 1;
  const tx = dx / len;
  const tz = dz / len;
  const cxp = x - tx * 8.5;
  const czp = z - tz * 11;
  const wantPos = new THREE.Vector3(cxp, heightAt(cxp, czp) + 3.1, czp);
  const wantLook = new THREE.Vector3(x + tx * 12, heightAt(x + tx * 12, z + tz * 12) + 1.9, z + tz * 12);
  if (!init) {
    camPos.copy(wantPos);
    lookAt.copy(wantLook);
    init = true;
  } else {
    const k = 1 - Math.exp(-5 * dt);
    camPos.lerp(wantPos, k);
    lookAt.lerp(wantLook, k);
  }
  camera.position.copy(camPos);
  camera.lookAt(lookAt);
}

const clock = new THREE.Clock();
let logged = false;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (view !== "over") updateChase(dt);
  renderer.render(scene, camera);
  if (!logged) {
    logged = true;
    console.log(
      "world preview draw calls:",
      renderer.info.render.calls,
      "triangles:",
      renderer.info.render.triangles
    );
  }
});

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

(window as unknown as { __world?: THREE.Group; __scene?: THREE.Scene }).__world =
  world;
(window as unknown as { __scene?: THREE.Scene }).__scene = scene;