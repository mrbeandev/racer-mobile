import * as THREE from "three";
import type { PerfMonitor } from "../perf.js";
import { AdaptiveQuality, deviceInfo, pixelRatioFor, qualityPref, resolveQuality, type QualitySettings } from "./quality.js";
import { driftYaw, getTrack, sceneryForTrack, type Scenery } from "@racer/shared";
import type { RenderCar } from "../game/netstate.js";
import { buildWorld, createWorldFog } from "./world.js";
import type { WorldTune } from "./worldTune.js";
import { SCENES } from "./themes.js";
import { headlightPool, type Deco } from "./deco.js";
import { cameraDistance } from "../settings.js";
import { loadCars, type CarParts } from "./models.js";

/**
 * Pooled tyre-smoke puffs: one InstancedMesh of camera-facing soft sprites.
 * Each puff is a quad billboarded in the vertex shader (instance position +
 * uniform scale from instanceMatrix, per-instance rotation), shaded as a
 * wispy procedural puff with per-instance alpha, fog-aware so it melts into
 * the world haze. Emitted at the rear wheels when a car slides; puffs drift
 * backward, rise, spread and fade over ~2 s.
 */
const SMOKE_VERT = /* glsl */ `
attribute float aAlpha;
attribute float aRot;
varying float vAlpha;
varying vec2 vUv;
varying vec2 vSeed;
#include <fog_pars_vertex>

void main() {
  vUv = uv;
  vAlpha = aAlpha;
  // per-instance noise offset derived from the rotation angle
  float seed = fract(aRot * 13.71);
  vSeed = vec2(seed * 43.7, fract(seed * 7.31) * 31.7);
  // billboard: instance position + uniform scale from the instance matrix;
  // offset the quad along the camera basis (rows of viewMatrix), rotated.
  vec3 iPos = instanceMatrix[3].xyz;
  float scale = length(instanceMatrix[0].xyz);
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float cr = cos(aRot);
  float sr = sin(aRot);
  vec2 p = vec2(position.x * cr - position.y * sr, position.x * sr + position.y * cr);
  vec3 wp = iPos + (camRight * p.x + camUp * p.y) * scale;
  vec4 mvPosition = modelViewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const SMOKE_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
varying vec2 vUv;
varying vec2 vSeed;
#include <fog_pars_fragment>

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  // soft puff: radial falloff distorted by 2 octaves of value noise (wispy edge)
  float n = 0.62 * vnoise(vUv * 3.0 + vSeed) + 0.38 * vnoise(vUv * 7.0 + vSeed * 1.7);
  float r = length(vUv - 0.5) + (n - 0.5) * 0.24;
  float mask = smoothstep(0.5, 0.0, r);
  // slightly darker at the bottom of the sprite for volume
  vec3 col = uColor * mix(0.78, 1.0, smoothstep(0.0, 0.85, vUv.y));
  gl_FragColor = vec4(col, vAlpha * mask);
  #include <fog_fragment>
  gl_FragColor = linearToOutputTexel(gl_FragColor);
}
`;

class TyreSmoke {
  readonly mesh: THREE.InstancedMesh;
  private n = 400;
  private next = 0;
  private life = new Float32Array(this.n); // total life in s; <= 0 = dead
  private age = new Float32Array(this.n);
  private pos = new Float32Array(this.n * 3);
  private vel = new Float32Array(this.n * 3);
  private sizeA = new Float32Array(this.n); // start size, m
  private sizeB = new Float32Array(this.n); // end size, m
  private alphaMax = new Float32Array(this.n);
  private rot = new Float32Array(this.n);
  private rotSpd = new Float32Array(this.n);
  private dummy = new THREE.Object3D();

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    const aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(this.n), 1);
    const aRot = new THREE.InstancedBufferAttribute(new Float32Array(this.n), 1);
    aAlpha.setUsage(THREE.DynamicDrawUsage);
    aRot.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("aAlpha", aAlpha);
    geo.setAttribute("aRot", aRot);
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uColor: { value: new THREE.Color(0xd8d2c8) } },
      ]),
      vertexShader: SMOKE_VERT,
      fragmentShader: SMOKE_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true, // fade into the world fog like everything else
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.n);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.n; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
  }

  /** Spawn one puff at (x,y,z); (vx,vz) is the backward velocity direction. */
  emit(x: number, y: number, z: number, vx: number, vz: number, strength: number) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    const st = Math.min(1, Math.max(0, strength));
    this.pos[i * 3] = x + (Math.random() - 0.5) * 0.3;
    this.pos[i * 3 + 1] = y + (Math.random() - 0.5) * 0.15;
    this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.3;
    // 15% of the car velocity carried backward + random spread, rising
    this.vel[i * 3] = vx * 0.15 + (Math.random() - 0.5) * 2.0;
    this.vel[i * 3 + 1] = 0.4 + Math.random() * 0.5;
    this.vel[i * 3 + 2] = vz * 0.15 + (Math.random() - 0.5) * 2.0;
    this.life[i] = 1.6 + Math.random(); // 1.6..2.6 s
    this.age[i] = 0;
    this.sizeA[i] = (0.6 + Math.random() * 0.3) * (0.75 + 0.25 * st);
    this.sizeB[i] = (3.5 + Math.random() * 1.5) * (0.85 + 0.15 * st);
    this.alphaMax[i] = 0.35 * st + 0.1;
    this.rot[i] = Math.random() * Math.PI * 2;
    this.rotSpd[i] = (Math.random() - 0.5) * 0.8; // slow swirl
  }

  update(dt: number) {
    const geo = this.mesh.geometry;
    const aAlpha = geo.getAttribute("aAlpha") as THREE.InstancedBufferAttribute;
    const aRot = geo.getAttribute("aRot") as THREE.InstancedBufferAttribute;
    const alphaArr = aAlpha.array as Float32Array;
    const rotArr = aRot.array as Float32Array;
    const drag = Math.exp(-1.5 * dt);
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        // dead: alpha 0, scale 0 (written once)
        this.life[i] = 0;
        alphaArr[i] = 0;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const i3 = i * 3;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      // horizontal drag + turbulence, slow buoyant rise
      this.vel[i3] = this.vel[i3] * drag + (Math.random() - 0.5) * 0.6 * dt;
      this.vel[i3 + 2] = this.vel[i3 + 2] * drag + (Math.random() - 0.5) * 0.6 * dt;
      this.vel[i3 + 1] += 0.1 * dt;
      this.rot[i] += this.rotSpd[i] * dt;
      // grow with ease-out; alpha fades in over the first 10%, then (1-t)^1.5
      const grow = 1 - (1 - t) * (1 - t);
      const s = this.sizeA[i] + (this.sizeB[i] - this.sizeA[i]) * grow;
      const fadeIn = Math.min(1, t / 0.1);
      alphaArr[i] = this.alphaMax[i] * fadeIn * Math.pow(1 - t, 1.5);
      rotArr[i] = this.rot[i];
      this.dummy.position.set(this.pos[i3], this.pos[i3 + 1], this.pos[i3 + 2]);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    aAlpha.needsUpdate = true;
    aRot.needsUpdate = true;
  }
}

/** Pooled skid-mark quads (one InstancedMesh), laid flat at the rear wheels. */
class SkidMarks {
  readonly mesh: THREE.InstancedMesh;
  private n = 600;
  private next = 0;
  private dummy = new THREE.Object3D();
  constructor() {
    const geo = new THREE.PlaneGeometry(0.28, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x1e1c1b,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.n);
    this.mesh.frustumCulled = false;
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.n; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
  }
  /** Mark from (ax,az) to (bx,bz) at height y. */
  add(ax: number, az: number, bx: number, bz: number, y: number) {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05 || len > 3) return;
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.dummy.position.set((ax + bx) / 2, y + 0.04, (az + bz) / 2);
    this.dummy.rotation.set(0, Math.atan2(bx - ax, bz - az), 0);
    this.dummy.scale.set(1, 1, len);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

interface CarVisual {
  group: THREE.Group;
  /** Leans and drifts; wheels and flame are attached to it. */
  body: THREE.Group;
  wheels: THREE.Mesh[];
  livery: number;
  wheelR: number;
  flame: THREE.Group;
  steer: number;
  lean: number;
  sm?: { y: number; p: number; r: number }; // body attitude, and the height drawn last
  /** Soft dark patch under body and wheels: ties the car to the road. */
  shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  air: number;
  /** Suspension: body height offset and its speed. */
  sus: number;
  susV: number;
  prev?: { heading: number; speed: number }; // for slip detection
  yawRate: number;
  smokeAcc?: number;
  skidPrev?: [number, number, number, number] | null; // last rear-wheel points while skidding
}

const FLAME_CORE_MAT = new THREE.MeshBasicMaterial({
  color: 0xffe2a8,
  transparent: true,
  opacity: 0.9,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  fog: false,
});
const FLAME_OUTER_MAT = new THREE.MeshBasicMaterial({
  color: 0xe8864a,
  transparent: true,
  opacity: 0.55,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  fog: false,
});

/** Twin additive exhaust flames, hidden until boosting. Attach to the car root group. */
function buildFlame(): THREE.Group {
  const flame = new THREE.Group();
  const outerGeo = new THREE.ConeGeometry(0.2, 1.8, 5);
  outerGeo.rotateX(-Math.PI / 2); // tip -> local -Z (backward)
  outerGeo.translate(0, 0, -0.9);
  const coreGeo = new THREE.ConeGeometry(0.1, 1.1, 5);
  coreGeo.rotateX(-Math.PI / 2);
  coreGeo.translate(0, 0, -0.55);
  for (const sx of [-0.4, 0.4]) {
    const f = new THREE.Group();
    f.add(new THREE.Mesh(outerGeo, FLAME_OUTER_MAT), new THREE.Mesh(coreGeo, FLAME_CORE_MAT));
    f.position.set(sx, 0.45, -2.1);
    flame.add(f);
  }
  flame.visible = false;
  return flame;
}

let contactTex: THREE.CanvasTexture | null = null;
function contactShadow(): CarVisual["shadow"] {
  if (!contactTex) {
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 192; // 3 x 6 m
    const x = c.getContext("2d")!;
    const blob = (px: number, py: number, rx: number, ry: number, a: number, core: number) => {
      x.save();
      x.translate(px, py);
      x.scale(rx, ry);
      const g = x.createRadialGradient(0, 0, core, 0, 0, 1);
      g.addColorStop(0, `rgba(0,0,0,${a})`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = g;
      x.fillRect(-1, -1, 2, 2);
      x.restore();
    };
    blob(48, 96, 46, 92, 0.72, 0.45);
    for (const px of [23, 73]) for (const py of [54, 138]) blob(px, py, 12, 18, 0.95, 0.3);
    contactTex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(3, 6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: contactTex, color: 0x0a0a10, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
  );
  m.renderOrder = 1;
  return m;
}

export class SceneView {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  cars = new Map<string, CarVisual>();
  /** Livery index per player id (set from the player list). */
  liveries = new Map<string, number>();
  private carParts: CarParts[] | null = null;
  private disposed = false;
  private onResize: () => void;
  terrainHeight: (x: number, z: number) => number = () => 0;
  /** Set by the world tuner's free camera: skip the chase camera. */
  cameraOverride = false;
  /** Live world tuning API (world.ts), undefined until built. */
  worldTune: WorldTune | undefined;
  /** Per-frame hook (world tuner), called before render. */
  onBeforeRender: ((dt: number) => void) | null = null;
  /** Local car's current tyre-slip strength 0..1 (drives squeal audio). */
  localSlip = 0;
  private localId = "";
  private camPos = new THREE.Vector3(0, 30, -40);
  /** Aerial view in front of the finish line once the local car has finished. */
  private finishCam: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  private camLook = new THREE.Vector3();
  /** scratch vectors: no per-frame allocation (GC hitches on phones) */
  private tmpV = new THREE.Vector3();
  private tmpOut = new THREE.Vector3();
  private fovKick = 0; // 0..1 eased while the local car boosts
  private smoke = new TyreSmoke();
  private skids = new SkidMarks();
  private scenery: Scenery | undefined;
  private decoTick: Deco["tick"] | undefined;
  private headlights = false;

  /** Active graphics preset (render/quality.ts). */
  readonly quality: QualitySettings;
  /** FPS-driven resolution scaler (active only for the "auto" preference). */
  readonly adaptive: AdaptiveQuality;
  /** GPU timer hooks around the main render call (perf.ts). */
  onRenderWrap: { before: () => void; after: () => void } | null = null;
  /** Performance monitor attached by main.ts. */
  perf: PerfMonitor | null = null;

  constructor(container: HTMLElement, readonly trackId: string) {
    const pref = qualityPref();
    this.quality = resolveQuality(pref);
    const q = this.quality;
    this.renderer = new THREE.WebGLRenderer({
      antialias: q.antialias,
      powerPreference: "high-performance",
    });
    const basePR = () => pixelRatioFor(q, container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(basePR());
    // user-tuned setup 2026-12-18: NoToneMapping (exposure is inert without tone mapping; kept for the tuner)
    this.renderer.toneMappingExposure = 0.53;
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.type = q.level === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.renderer.domElement.style.cssText += ";position:absolute;inset:0";
    container.appendChild(this.renderer.domElement);
    // adapt on every preset: a fixed preset sets the starting point and caps,
    // FPS still drives resolution down (your tablet on "Low" never adapted)
    this.adaptive = new AdaptiveQuality(
      true,
      (scale) => {
        this.renderer.setPixelRatio(basePR() * scale);
        this.renderer.setSize(container.clientWidth, container.clientHeight);
      },
      () => this.setShadows(false)
    );
    (window as unknown as { __quality?: unknown }).__quality = { pref, settings: q, adaptive: this.adaptive, device: deviceInfo() };

    // far must cover the world.ts sky dome (1500) and terrain rim (2000)
    this.camera = new THREE.PerspectiveCamera(
      65,
      container.clientWidth / container.clientHeight,
      0.1,
      2200
    );

    this.scene.fog = createWorldFog();

    // same inputs the server uses for obstacle collision (one source of truth)
    const { points, halfWidth, seed, theme } = sceneryForTrack(trackId);
    const world = buildWorld({ points, halfWidth, seed, theme, terrainDetail: q.terrain, shape: getTrack(trackId) });
    this.decoTick = world.userData.tick as Deco["tick"] | undefined;
    this.headlights = !!theme && !!SCENES[theme].headlights;
    // preset: shadow resolution + decorative grass density (trees/rocks always drawn: they collide)
    world.traverse((o) => {
      if ((o as THREE.DirectionalLight).isDirectionalLight) {
        const l = o as THREE.DirectionalLight;
        l.castShadow = q.shadows;
        l.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
        if (q.shadowMapSize < 2048) {
          // few texels: cover less ground, sharper
          const cam = l.shadow.camera;
          cam.left = cam.bottom = -52;
          cam.right = cam.top = 52;
          cam.updateProjectionMatrix();
        }
      }
      if ((o.name === "grass" || o.name === "bushes") && (o as THREE.InstancedMesh).isInstancedMesh) {
        const g = o as THREE.InstancedMesh;
        g.count = Math.floor(g.count * q.grass);
        if (g.count === 0) g.visible = false;
      }
      // Low: the farthest mountain ring is mostly hidden by the middle one (overdraw)
      if (q.level === "low" && o.name === "mtn-far") o.visible = false;
      if (o.name === "particles" && q.level !== "high") {
        const g = (o as THREE.Points).geometry;
        g.setDrawRange(0, Math.floor(g.attributes.position.count * (q.level === "low" ? 0.3 : 0.6)));
      }
    });
    this.scene.add(world);
    this.scene.add(this.smoke.mesh, this.skids.mesh);
    world.userData.points = points; // debug/autopilot hook (track centerline)
    this.scenery = world.userData.scenery as Scenery | undefined;
    const hAt = world.userData.heightAt as ((x: number, z: number) => number) | undefined;
    if (hAt) this.terrainHeight = hAt;
    this.worldTune = world.userData.tune as WorldTune | undefined;
    void loadCars()
      .then((cars) => { this.carParts = cars; })
      .catch((err) => console.error("car model load failed", err));

    // debug hook for visual inspection
    (window as unknown as { __scene?: THREE.Scene }).__scene = this.scene;
    (window as unknown as { __view?: SceneView }).__view = this;
    (window as unknown as { __THREE?: typeof THREE }).__THREE = THREE; // inspection tooling

    this.onResize = () => {
      this.camera.aspect = container.clientWidth / container.clientHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(basePR() * this.adaptive.scale);
      this.renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener("resize", this.onResize);
  }

  /** Free the GPU resources and remove the canvas (track or quality change). */
  dispose(): void {
    this.disposed = true;
    window.removeEventListener("resize", this.onResize);
    const shared = new Set<unknown>((this.carParts ?? []).flatMap((p) => [p.body, p.wheel, p.material]));
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !shared.has(m.geometry)) m.geometry.dispose();
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /** Back to the chase camera with clean track surfaces (rematch). */
  resetRace(): void {
    this.finishCam = null;
    this.camReady = false;
    this.camera.clearViewOffset();
  }

  /**
   * Menu backdrop: the chosen car parked on the grid with a slow orbiting
   * camera. Also compiles every shader, so the race starts without a hitch.
   */
  showroom(livery: number, dt: number, spot: DOMRect | null): void {
    const pts = this.scene.getObjectByName("world")!.userData.points as [number, number][];
    const n = pts.length;
    const [x, z] = pts[n - 6];
    const [nx, nz] = pts[n - 5];
    const heading = Math.atan2(nx - x, nz - z);
    this.liveries.set("showroom", livery);
    this.showAngle += dt * 0.12;
    const a = heading + 0.65 + Math.sin(this.showAngle) * 0.55;
    const y = this.terrainHeight(x, z);
    const W = this.renderer.domElement.clientWidth || 1;
    const H = this.renderer.domElement.clientHeight || 1;
    const w = spot?.width ?? W;
    const h = spot?.height ?? H;
    // far enough that the car fits between the arrows (and above its name)
    const span = 2 * Math.tan((21 * Math.PI) / 180);
    const dist = Math.max(5.6, Math.min(16, Math.max((5.4 * H) / (span * Math.max(80, w - 110)), (2.6 * H) / (span * h * 0.62))));
    this.camera.position.set(x + Math.sin(a) * dist, y + 1.7 * (dist / 6.4), z + Math.cos(a) * dist);
    this.camera.lookAt(x, y + 0.75, z);
    this.camera.fov = 42;
    // slide the picture so the car sits in the middle of its spot
    const cx = spot ? spot.left + w / 2 : W / 2;
    const cy = spot ? spot.top + h / 2 : H / 2;
    this.camera.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H);
    const over = this.cameraOverride;
    this.cameraOverride = true;
    this.update([{ id: "showroom", x, z, heading, speed: 0, lap: 0, pos: 1 }], "showroom", dt);
    this.cameraOverride = over;
  }
  private showAngle = 0;
  private camReady = false;
  private lookY = 0;

  /**
   * Local car crossed the line: frame an elevated shot ahead of where it will
   * coast to a stop, looking back at it and down the track toward the line so
   * the cars finishing behind are in view.
   */
  startFinishCam(car: { x: number; z: number; heading: number; speed: number }): void {
    if (this.finishCam) return;
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    const rx = -Math.cos(car.heading);
    const rz = Math.sin(car.heading);
    // coast distance with the server's finish brake (0.3 x 22 m/s^2 + drag)
    const v = Math.max(0, car.speed);
    const stop = Math.max(18, Math.min(90, (v * v) / (2 * (0.3 * 22 + 1.2 + 0.35 * v * 0.5))));
    const ax = car.x + fx * stop;
    const az = car.z + fz * stop;
    const ground = this.terrainHeight(ax, az);
    const pos = new THREE.Vector3(ax + fx * 17 + rx * 6, ground + 12.5, az + fz * 17 + rz * 6);
    // aim between the stopped car and the finish line behind it
    const lx = car.x + fx * stop * 0.35;
    const lz = car.z + fz * stop * 0.35;
    const look = new THREE.Vector3(lx, this.terrainHeight(lx, lz) + 0.6, lz);
    this.finishCam = { pos, look };
  }

  /** Shadows permitted by the graphics preset and the FPS adapter. */
  get shadowsAllowed(): boolean {
    return this.quality.shadows && !this.adaptive.shadowsDisabled;
  }

  /** Turn shadows on/off at runtime (materials must recompile their shaders). */
  setShadows(on: boolean): void {
    if (this.renderer.shadowMap.enabled === on) return;
    this.renderer.shadowMap.enabled = on;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
    });
  }

  private buildCar(livery: number): CarVisual {
    const parts = this.carParts![livery];
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);
    const shell = new THREE.Mesh(parts.body, parts.material);
    shell.castShadow = shell.receiveShadow = true;
    body.add(shell);
    const wheels = parts.wheels.map((at) => {
      const w = new THREE.Mesh(parts.wheel, parts.material);
      w.position.copy(at);
      w.rotation.order = "YXZ"; // steer first, then roll
      w.castShadow = true;
      group.add(w);
      return w;
    });
    if (this.headlights) group.add(headlightPool());
    const flame = buildFlame();
    body.add(flame);
    return { group, body, wheels, livery, wheelR: parts.wheelR, flame, steer: 0, lean: 0, yawRate: 0, shadow: contactShadow(), air: 0, sus: 0, susV: 0 };
  }

  /** Wheel spin/steer, body lean and drift angle from the car's motion. */
  private animateCar(v: CarVisual, c: RenderCar, dt: number): void {
    const k = 1 - Math.exp(-12 * dt);
    const speed = Math.abs(c.speed);
    const want = speed > 1 ? Math.atan((2.63 * v.yawRate) / Math.max(4, speed)) * Math.sign(c.speed) * 1.6 : 0;
    v.steer += (Math.max(-0.5, Math.min(0.5, want)) - v.steer) * k;
    v.lean += (Math.max(-0.06, Math.min(0.06, v.yawRate * speed * 0.0016)) - v.lean) * k;
    v.body.rotation.z = v.lean;
    v.group.rotation.y = c.heading + driftYaw(c.lateral ?? 0, c.speed);
    v.wheels.forEach((w, i) => {
      const right = i % 2 === 1; // the model's rim faces +X; turn it round on the other side
      w.rotation.y = (right ? 0 : Math.PI) + (i < 2 ? v.steer : 0);
      w.rotation.x += ((c.speed * dt) / v.wheelR) * (right ? 1 : -1);
    });
  }

  /** Sample surface height at the 4 wheel corners; seat the car on the ground (y + pitch + roll). */
  private groundContact(v: CarVisual, c: RenderCar, dt: number): void {
    if (!this.terrainHeight) return;
    const hAt = this.terrainHeight;
    const h = c.heading;
    const fx = Math.sin(h),
      fz = Math.cos(h); // forward
    const rx = fz,
      rz = -fx; // right
    const wx = 0.95,
      wz = 1.3; // footprint half-tread / half-wheelbase
    const at = (lx: number, lz: number) => hAt(c.x + rx * lx + fx * lz, c.z + rz * lx + fz * lz);
    const hFL = at(-wx, wz),
      hFR = at(wx, wz),
      hRL = at(-wx, -wz),
      hRR = at(wx, -wz);
    const ground = hAt(c.x, c.z);
    const air = c.air ?? 0;
    const flying = air > 0.12;
    const slope = Math.atan2((hFL + hFR) / 2 - (hRL + hRR) / 2, wz * 2); // + = uphill ahead
    const tilt = Math.atan2((hFR + hRR) / 2 - (hFL + hRL) / 2, wx * 2); // + = higher on right
    // The height is exact, never smoothed: easing it left the car hanging above
    // the road downhill and sunk into it uphill. Only the attitude is eased.
    const y = ground + air;
    const s = v.sm ?? { y, p: slope, r: tilt };
    const flight = Math.atan2(y - s.y, Math.max(0.05, Math.abs(c.speed) * dt)); // nose follows the arc
    const k = 1 - Math.exp(-(flying ? 4 : 18) * dt);
    s.p += ((flying ? Math.max(-0.35, Math.min(0.35, flight)) : slope) - s.p) * k;
    s.r += ((flying ? 0 : tilt) - s.r) * k;
    // landing: the body sinks into its springs
    if (!flying && v.air > 0.25) {
      v.susV = -Math.min(3.2, 1 + (s.y - y) / Math.max(0.01, dt) * 0.18);
      this.onLand(v, c, y);
    }
    v.air = flying ? Math.max(v.air, air) : 0;
    v.susV += (-v.sus * 260 - v.susV * 17) * dt;
    v.sus = Math.max(-0.16, Math.min(0.1, v.sus + v.susV * dt));
    v.body.position.y = v.sus;
    s.y = y;
    v.sm = s;
    v.group.rotation.order = "YXZ";
    v.group.position.y = y;
    v.group.rotation.x = -s.p; // positive rotation.x pitches the nose down
    v.group.rotation.z = s.r;
    const sh = v.shadow;
    sh.position.set(c.x, ground + 0.045, c.z);
    sh.rotation.order = "YXZ";
    sh.rotation.set(-slope, h + driftYaw(c.lateral ?? 0, c.speed), tilt);
    sh.scale.setScalar(1 + air * 0.12);
    sh.material.opacity = 0.8 / (1 + air * 1.1);
  }

  /** Called when any car touches down. */
  private onLand(v: CarVisual, c: RenderCar, y: number): void {
    const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
    for (let i = 0; i < 10; i++) {
      const side = i % 2 ? 0.9 : -0.9, back = i < 4 ? 1.3 : -1.3;
      this.smoke.emit(c.x + fx * back + fz * side, y + 0.25, c.z + fz * back - fx * side, fz * side * 9 - fx * 6, -fx * side * 9 - fz * 6, 0.7);
    }
    if (c.id === this.localId) {
      this.shake = Math.min(1, v.air * 0.4);
      this.onTouchdown?.(v.air);
    }
  }
  private shake = 0;
  /** The local car landed after a jump (peak height, m): sound and rumble. */
  onTouchdown: ((height: number) => void) | null = null;

  /** Sync car meshes to interpolated state; chase-cams the local car. */
  update(cars: RenderCar[], localId: string, dt: number) {
    if (this.disposed) return;
    this.localId = localId;
    const seen = new Set<string>();
    for (const c of cars) {
      seen.add(c.id);
      let v = this.cars.get(c.id);
      const livery = this.liveries.get(c.id) ?? 0;
      if (v && v.livery !== livery) {
        this.scene.remove(v.group, v.shadow);
        v = undefined;
      }
      if (!v) {
        if (!this.carParts) continue; // still downloading
        v = this.buildCar(livery);
        this.cars.set(c.id, v);
        this.scene.add(v.group, v.shadow);
      }
      // three.js: heading 0 = +z; our heading 0 = +z too (x=sin, z=cos)
      v.group.position.set(c.x, 0, c.z);
      this.groundContact(v, c, dt);
      this.emitSmoke(v, c, dt);
      this.animateCar(v, c, dt);
      v.flame.visible = !!c.boosting;
      if (c.boosting) {
        // cheap flicker: stretch/jitter the flame each frame
        const f = 0.85 + Math.random() * 0.5;
        v.flame.scale.set(1, 1, f);
      }
    }
    for (const [id, v] of this.cars) {
      if (!seen.has(id)) {
        this.scene.remove(v.group, v.shadow);
        this.cars.delete(id);
      }
    }

    // chase camera on local car
    // photo mode (dev/test): window.__photo = {x, z, heading} frames the chase cam there
    const photo = (window as unknown as { __photo?: { x: number; z: number; heading: number } }).__photo;
    const local = photo
      ? ({ id: "photo", x: photo.x, z: photo.z, heading: photo.heading, speed: 0, lap: 0, pos: 0 } as RenderCar)
      : cars.find((c) => c.id === localId);
    if (photo) this.camPos.set(
      photo.x - Math.sin(photo.heading) * 8.5,
      this.terrainHeight(photo.x, photo.z) + 3.1,
      photo.z - Math.cos(photo.heading) * 8.5
    );
    if (local && this.finishCam && !this.cameraOverride) {
      // slow glide into the finish shot, then hold it
      const k = 1 - Math.exp(-1.6 * dt);
      this.camPos.lerp(this.finishCam.pos, k);
      this.camLook.lerp(this.finishCam.look, k);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.fovKick *= 1 - Math.min(1, 4 * dt);
      this.camera.fov += (55 - this.camera.fov) * Math.min(1, 2 * dt);
      this.camera.updateProjectionMatrix();
    } else if (local && !this.cameraOverride) {
      // reference framing: low chase cam, horizon ~38% down the frame
      const back = 6.7 * cameraDistance();
      const height = 2.55 * (0.4 + 0.6 * cameraDistance());
      const fx = Math.sin(local.heading);
      const fz = Math.cos(local.heading);
      const tx = local.x - fx * back;
      const tz = local.z - fz * back;
      const carY = this.terrainHeight(local.x, local.z) + (local.air ?? 0);
      // never dip below the terrain behind the car (crests)
      const camY = Math.max(carY + height, this.terrainHeight(tx, tz) + 1.5);
      const k = 1 - Math.exp(-6 * dt);
      this.tmpV.set(tx, camY, tz);
      const snap = !this.camReady;
      if (this.camReady) this.camPos.lerp(this.tmpV, k);
      else this.camPos.copy(this.tmpV); // first race frame: don't fly in from the menu shot
      this.camReady = true;
      this.camera.position.copy(this.unoccluded(this.camPos, local, carY));
      // look along the slope, eased, so ramps and crests don't jerk the view
      const aheadY = Math.max(-2.5, Math.min(2.5, this.terrainHeight(local.x + fx * 12, local.z + fz * 12) - this.terrainHeight(local.x, local.z)));
      const wantY = carY + 1 + aheadY * 0.5;
      this.lookY = snap ? wantY : this.lookY + (wantY - this.lookY) * (1 - Math.exp(-14 * dt));
      this.shake *= Math.exp(-7 * dt);
      this.camera.position.y += Math.sin(performance.now() * 0.055) * 0.16 * this.shake;
      this.camLook.set(local.x + fx * 12, this.lookY, local.z + fz * 12);
      this.camera.lookAt(this.camLook);
      this.fovKick += ((local.boosting ? 1 : 0) - this.fovKick) * (1 - Math.exp(-5 * dt));
      this.camera.fov = 50 + Math.min(10, Math.abs(local.speed) * 0.25) + 6 * this.fovKick;
      this.camera.updateProjectionMatrix();
    }

    // shadows cover the area ahead of the player
    const reach = this.quality.shadowMapSize < 2048 ? 28 : 45;
    if (local) this.worldTune?.focusShadows(local.x + Math.sin(local.heading) * reach, local.z + Math.cos(local.heading) * reach);
    this.decoTick?.(dt, this.camera, this.renderer.domElement.height);
    this.smoke.update(dt);
    this.onBeforeRender?.(dt);
    this.onRenderWrap?.before();
    this.renderer.render(this.scene, this.camera);
    this.onRenderWrap?.after();
    this.adaptive.frame(performance.now());
  }

  /**
   * Keep scenery (tree canopies/trunks, rocks) from filling the frame: if a
   * tree sits between the car and the chase camera, or the camera is inside a
   * canopy, pull the camera in front of it (toward the car).
   */
  private unoccluded(cam: THREE.Vector3, car: RenderCar, carY: number): THREE.Vector3 {
    const sc = this.scenery;
    if (!sc) return cam;
    const ax = car.x, az = car.z;
    const bx = cam.x, bz = cam.z;
    const ex = bx - ax, ez = bz - az;
    const len2 = ex * ex + ez * ez;
    if (len2 < 1e-6) return cam;
    let tMin = 1;
    const test = (x: number, z: number, r: number) => {
      // param of closest point on car->cam segment
      let t = ((x - ax) * ex + (z - az) * ez) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + ex * t, pz = az + ez * t;
      if (Math.hypot(px - x, pz - z) < r) {
        // place camera just in front of the obstacle (toward the car)
        const back = r / Math.sqrt(len2);
        tMin = Math.min(tMin, Math.max(0.25, t - back));
      }
    };
    for (const t of sc.trees) {
      if (Math.abs(t.x - ax) > 14 || Math.abs(t.z - az) > 14) continue;
      test(t.x, t.z, 1.45 * t.s * 0.9); // canopy footprint
    }
    for (const r of sc.rocks) {
      if (Math.abs(r.x - ax) > 14 || Math.abs(r.z - az) > 14) continue;
      test(r.x, r.z, r.r + 0.3);
    }
    if (tMin >= 1) return cam;
    const out = this.tmpOut.set(ax + ex * tMin, cam.y, az + ez * tMin);
    out.y = Math.max(carY + 1.8, Math.min(cam.y, carY + 1.8 + 1.3 * tMin));
    return out;
  }

  /** Tyre smoke from rear wheels while sliding (yaw rate x speed) or launching. */
  private emitSmoke(v: CarVisual, c: RenderCar, dt: number): void {
    const prev = v.prev;
    v.prev = { heading: c.heading, speed: c.speed };
    if (!prev || dt <= 0) return;
    let dh = c.heading - prev.heading;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    v.yawRate += (dh / dt - v.yawRate) * (1 - Math.exp(-15 * dt));
    const yawRate = Math.abs(v.yawRate);
    const accel = (c.speed - prev.speed) / dt;
    const slide = yawRate * Math.abs(c.speed); // lateral accel proxy, m/s^2
    const launch = accel > 9 && c.speed > 2 && c.speed < 18 ? 1 : 0;
    const strength = (c.air ?? 0) > 0.12 ? 0 : Math.min(1, Math.max(0, (slide - 14) / 20) + launch * 0.6);
    const fx = Math.sin(c.heading);
    const fz = Math.cos(c.heading);
    const y = v.group.position.y;
    // skid marks: connect rear-wheel points frame to frame while skidding
    const rl: [number, number] = [c.x - fx * 1.4 - fz * 0.75, c.z - fz * 1.4 + fx * 0.75];
    const rr: [number, number] = [c.x - fx * 1.4 + fz * 0.75, c.z - fz * 1.4 - fx * 0.75];
    if (strength > 0.15) {
      const p = v.skidPrev;
      if (p) {
        this.skids.add(p[0], p[1], rl[0], rl[1], this.terrainHeight(rl[0], rl[1]));
        this.skids.add(p[2], p[3], rr[0], rr[1], this.terrainHeight(rr[0], rr[1]));
      }
      v.skidPrev = [rl[0], rl[1], rr[0], rr[1]];
    } else {
      v.skidPrev = null;
    }
    if (c.id === this.localId) {
      // expose slip strength for the audio engine; decay when not sliding
      this.localSlip = strength > 0 ? strength : Math.max(0, this.localSlip - dt * 4);
    }
    if (strength <= 0) return;
    v.smokeAcc = (v.smokeAcc ?? 0) + dt * 30 * strength; // puffs per second
    while (v.smokeAcc >= 1) {
      v.smokeAcc -= 1;
      for (const side of [-0.85, 0.85]) {
        const wx = c.x - fx * 1.4 + fz * side;
        const wz = c.z - fz * 1.4 - fx * side;
        this.smoke.emit(wx, y + 0.35, wz, -fx * c.speed, -fz * c.speed, strength);
      }
    }
  }
}
