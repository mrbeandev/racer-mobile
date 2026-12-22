// World look tuner (dev tool). Open with ?tune=1 or press F2 in a race.
// lil-gui panel over the live scene: camera (free fly / chase), sun, ambient,
// fog, exposure/tone mapping, every world colour. "Copy setup" puts the full
// current setup as JSON on the clipboard so it can be applied exactly.
import GUI from "lil-gui";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { WorldPalette, WorldTune } from "../render/worldTune.js";
import { applyLook, TONE_MAPPINGS as TONE } from "../render/look.js";

/** The parts of SceneView the tuner drives. */
export interface TunerHost {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** When set, SceneView skips its chase camera (tuner owns the camera). */
  cameraOverride: boolean;
}

const hex = (c: THREE.Color) => "#" + c.getHexString();

export class Tuner {
  private gui: GUI;
  private orbit: OrbitControls;
  private keys = new Set<string>();
  private state = {
    freeCamera: false,
    flySpeed: 25,
    fov: 50,
    exposure: 1,
    toneMapping: "None",
    shadows: true,
    hemiSky: "#ffffff",
    hemiGround: "#ffffff",
    hemiIntensity: 1,
    sunColor: "#ffffff",
    sunIntensity: 1,
    sunAzimuth: 0,
    sunElevation: 20,
    fogColor: "#ffffff",
    fogNear: 320,
    fogFar: 1600,
    background: "#000000",
    nearStrength: 0.35,
    terrainNoise: 0.055,
  };

  private palState: Record<string, string> = {};

  /** Reload panel values from the live scene. */
  private syncState() {
    const s = this.state;
    const r = this.host.renderer;
    const tune = this.tune;
    s.fov = this.host.camera.fov;
    s.exposure = r.toneMappingExposure;
    s.toneMapping = Object.keys(TONE).find((k) => TONE[k] === r.toneMapping) ?? "None";
    s.shadows = r.shadowMap.enabled;
    const fog = this.host.scene.fog as THREE.Fog | null;
    if (fog) {
      s.fogColor = hex(fog.color);
      s.fogNear = fog.near;
      s.fogFar = fog.far;
    }
    if (tune) {
      s.hemiSky = hex(tune.hemi.color);
      s.hemiGround = hex(tune.hemi.groundColor);
      s.hemiIntensity = tune.hemi.intensity;
      s.sunColor = hex(tune.sun.color);
      s.sunIntensity = tune.sun.intensity;
      const a = tune.getSunAngles();
      s.sunAzimuth = Math.round(a.azimuth * 10) / 10;
      s.sunElevation = Math.round(a.elevation * 10) / 10;
      s.nearStrength = tune.nearStrength;
      s.terrainNoise = tune.terrainNoise;
      Object.assign(this.palState, tune.palette);
    }
  }

  constructor(
    private host: TunerHost,
    private tune: WorldTune | undefined
  ) {
    const s = this.state;
    const r = host.renderer;
    this.syncState();
    const fog = host.scene.fog as THREE.Fog | null;

    this.orbit = new OrbitControls(host.camera, r.domElement);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;

    const gui = (this.gui = new GUI({ title: "World tuner (F2)", width: 320 }));
    gui.domElement.style.zIndex = "1000";
    gui.add({ copy: () => this.copy() }, "copy").name("COPY SETUP");
    gui.add({ paste: () => this.pastePrompt() }, "paste").name("Paste / apply setup");

    const cam = gui.addFolder("Camera");
    cam.add(s, "freeCamera").name("free fly (WASD/QE + drag)").onChange((v: boolean) => this.setFree(v));
    cam.add(s, "flySpeed", 2, 120, 1).name("fly speed m/s");
    cam.add(s, "fov", 20, 100, 1).onChange((v: number) => {
      host.camera.fov = v;
      host.camera.updateProjectionMatrix();
    });

    const rnd = gui.addFolder("Renderer");
    rnd.add(s, "toneMapping", Object.keys(TONE)).onChange((v: string) => {
      r.toneMapping = TONE[v];
      this.dirtyMaterials();
    });
    rnd.add(s, "exposure", 0.1, 3, 0.01).onChange((v: number) => (r.toneMappingExposure = v));
    rnd.add(s, "shadows").onChange((v: boolean) => {
      r.shadowMap.enabled = v;
      this.dirtyMaterials();
    });

    if (tune) {
      const sun = gui.addFolder("Sun");
      sun.addColor(s, "sunColor").name("colour").onChange((v: string) => tune.sun.color.set(v));
      sun.add(s, "sunIntensity", 0, 20, 0.05).name("intensity").onChange((v: number) => (tune.sun.intensity = v));
      const dir = () => tune.setSunAngles(s.sunAzimuth, s.sunElevation);
      sun.add(s, "sunAzimuth", -180, 180, 0.5).name("azimuth deg").onChange(dir);
      sun.add(s, "sunElevation", 1, 89, 0.5).name("elevation deg").onChange(dir);

      const amb = gui.addFolder("Ambient (hemisphere)");
      amb.addColor(s, "hemiSky").name("sky colour").onChange((v: string) => tune.hemi.color.set(v));
      amb.addColor(s, "hemiGround").name("ground colour").onChange((v: string) => tune.hemi.groundColor.set(v));
      amb.add(s, "hemiIntensity", 0, 10, 0.05).name("intensity").onChange((v: number) => (tune.hemi.intensity = v));
    }

    if (fog) {
      const f = gui.addFolder("Fog / atmosphere");
      f.addColor(s, "fogColor").name("colour").onChange((v: string) => fog.color.set(v));
      f.add(s, "fogNear", 0, 2000, 1).name("near").onChange((v: number) => (fog.near = v));
      f.add(s, "fogFar", 50, 4000, 1).name("far").onChange((v: number) => (fog.far = v));
    }

    if (tune) {
      const ter = gui.addFolder("Terrain");
      ter.add(s, "nearStrength", 0, 1, 0.01).name("near-road tint").onFinishChange((v: number) => {
        tune.nearStrength = v;
        tune.recolorTerrain();
      });
      ter.add(s, "terrainNoise", 0, 0.2, 0.005).name("facet noise").onFinishChange((v: number) => {
        tune.terrainNoise = v;
        tune.recolorTerrain();
      });

      const pal = gui.addFolder("Colours");
      const palState = this.palState;
      for (const key of Object.keys(palState)) {
        pal.addColor(palState, key).onChange((v: string) => tune.setPalette({ [key]: v } as Partial<WorldPalette>));
      }
      pal.close();
    }

    window.addEventListener("keydown", (e) => {
      if (e.code === "F2") {
        e.preventDefault();
        gui.show(gui._hidden);
        return;
      }
      if (s.freeCamera) this.keys.add(e.code);
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
  }

  get freeCamera(): boolean {
    return this.state.freeCamera;
  }

  private setFree(on: boolean) {
    this.host.cameraOverride = on;
    this.orbit.enabled = on;
    if (on) {
      // orbit around a point 20 m ahead of the camera
      const fwd = new THREE.Vector3();
      this.host.camera.getWorldDirection(fwd);
      this.orbit.target.copy(this.host.camera.position).addScaledVector(fwd, 20);
      this.orbit.update();
    }
  }

  /** Call every frame (after SceneView.update, before render is fine). */
  update(dt: number) {
    if (!this.state.freeCamera) return;
    const cam = this.host.camera;
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    const right = new THREE.Vector3().crossVectors(fwd, cam.up).normalize();
    const move = new THREE.Vector3();
    const k = this.keys;
    if (k.has("KeyW") || k.has("ArrowUp")) move.add(fwd);
    if (k.has("KeyS") || k.has("ArrowDown")) move.sub(fwd);
    if (k.has("KeyD") || k.has("ArrowRight")) move.add(right);
    if (k.has("KeyA") || k.has("ArrowLeft")) move.sub(right);
    if (k.has("KeyE") || k.has("Space")) move.y += 1;
    if (k.has("KeyQ") || k.has("ShiftLeft")) move.y -= 1;
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(this.state.flySpeed * dt);
      cam.position.add(move);
      this.orbit.target.add(move);
    }
    this.orbit.update();
  }

  /** Full current setup as a plain object. */
  snapshot(): Record<string, unknown> {
    const cam = this.host.camera;
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    return {
      version: 1,
      camera: {
        position: cam.position.toArray().map(r3),
        target: this.state.freeCamera
          ? this.orbit.target.toArray().map(r3)
          : cam.position.clone().addScaledVector(fwd, 20).toArray().map(r3),
        fov: r3(cam.fov),
      },
      renderer: {
        toneMapping: this.state.toneMapping,
        exposure: r3(this.host.renderer.toneMappingExposure),
        shadows: this.host.renderer.shadowMap.enabled,
      },
      sun: this.tune && {
        color: hex(this.tune.sun.color),
        intensity: r3(this.tune.sun.intensity),
        ...this.tune.getSunAngles(),
      },
      hemi: this.tune && {
        sky: hex(this.tune.hemi.color),
        ground: hex(this.tune.hemi.groundColor),
        intensity: r3(this.tune.hemi.intensity),
      },
      fog: (() => {
        const f = this.host.scene.fog as THREE.Fog | null;
        return f && { color: hex(f.color), near: r3(f.near), far: r3(f.far) };
      })(),
      terrain: this.tune && { nearStrength: this.tune.nearStrength, terrainNoise: this.tune.terrainNoise },
      palette: this.tune && { ...this.tune.palette },
    };
  }

  private async copy() {
    const text = JSON.stringify(this.snapshot(), null, 2);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // clipboard API needs https/localhost; fall back to a textarea
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    this.toast("Setup copied to clipboard");
  }

  private pastePrompt() {
    const text = window.prompt("Paste a setup JSON");
    if (!text) return;
    try {
      this.apply(JSON.parse(text));
      this.toast("Setup applied");
    } catch (e) {
      this.toast("Invalid setup: " + (e as Error).message);
    }
  }

  /** Apply a setup produced by snapshot(). Missing parts are left as-is. */
  apply(cfg: any) {
    applyLook(cfg, this.host.renderer, this.host.scene, this.tune);
    if (cfg.camera) {
      this.state.freeCamera = true;
      this.setFree(true);
      this.host.camera.position.fromArray(cfg.camera.position);
      this.orbit.target.fromArray(cfg.camera.target);
      this.host.camera.fov = cfg.camera.fov;
      this.host.camera.updateProjectionMatrix();
      this.orbit.update();
    }
    // refresh every control from the new live values
    this.syncState();
    this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }

  private dirtyMaterials() {
    this.host.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
    });
  }

  private toast(msg: string) {
    const el = document.createElement("div");
    el.textContent = msg;
    el.style.cssText =
      "position:fixed;left:50%;top:20px;transform:translateX(-50%);background:#222c;color:#fff;" +
      "padding:8px 16px;border-radius:8px;font:600 14px system-ui;z-index:1001";
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1800);
  }
}
