// Performance telemetry + on-device performance test.
//
// - PerfMonitor: per-frame timing (frame interval, JS time, GPU time when the
//   EXT_disjoint_timer_query_webgl2 extension exists), summarised every 5 s
//   during a race and POSTed to the server (/telemetry -> logs/telemetry.jsonl).
// - runPerfTest: cycles render settings for a few seconds each (shadows off,
//   lower resolution, hide terrain / trees / decoration, unlit materials) and
//   reports the FPS of each, so the cost of every part is measured on the
//   actual device. Start with ?perftest=1 or the menu button.
import * as THREE from "three";
import type { SceneView } from "./render/scene.js";
import { deviceInfo } from "./render/quality.js";
import { APP_COMMIT_SHORT } from "./appVersion.js";

const SESSION = Math.random().toString(36).slice(2, 10);

function post(rec: Record<string, unknown>): void {
  const body = JSON.stringify({ session: SESSION, commit: APP_COMMIT_SHORT, ...rec });
  try {
    if (navigator.sendBeacon && navigator.sendBeacon("/telemetry", new Blob([body], { type: "text/plain" }))) return;
  } catch { /* fall through */ }
  void fetch("/telemetry", { method: "POST", body, keepalive: true }).catch(() => {});
}

const pct = (arr: number[], p: number) => {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(p * a.length))];
};
const r1 = (n: number) => Math.round(n * 10) / 10;

/** GPU time per frame via WebGL2 timer queries (Adreno/most desktop; often missing on Mali). */
class GpuTimer {
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private gl: WebGL2RenderingContext | null;
  private pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  samples: number[] = [];

  constructor(renderer: THREE.WebGLRenderer) {
    const gl = renderer.getContext();
    this.gl = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext ? gl : null;
    this.ext = this.gl ? (this.gl.getExtension("EXT_disjoint_timer_query_webgl2") as GpuTimer["ext"]) : null;
  }

  get available(): boolean {
    return !!this.ext;
  }

  begin(): void {
    if (!this.gl || !this.ext || this.active || this.pending.length > 4) return;
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  end(): void {
    if (!this.gl || !this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
    this.poll();
  }

  private poll(): void {
    const gl = this.gl!;
    const disjoint = gl.getParameter(this.ext!.GPU_DISJOINT_EXT);
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      if (!disjoint) this.samples.push(ns / 1e6);
      gl.deleteQuery(q);
      this.pending.shift();
    }
  }
}

export class PerfMonitor {
  private intervals: number[] = [];
  private cpu: number[] = [];
  private last = 0;
  private frameStart = 0;
  private windowStart = performance.now();
  readonly gpu: GpuTimer;
  /** Latest 5 s summary (also shown by the FPS overlay). */
  latest: Record<string, number | string | boolean | null> | null = null;
  enabled = true;

  constructor(private view: SceneView, private extra: () => Record<string, unknown>) {
    this.gpu = new GpuTimer(view.renderer);
    view.onRenderWrap = {
      before: () => this.gpu.begin(),
      after: () => this.gpu.end(),
    };
    post({ type: "device", device: deviceInfo(), quality: view.quality, ua: navigator.userAgent, gpuTimer: this.gpu.available, screen: { w: innerWidth, h: innerHeight } });
  }

  /** Call at the very start of the rAF callback. */
  frameBegin(now: number): void {
    if (this.last) this.intervals.push(now - this.last);
    this.last = now;
    this.frameStart = performance.now();
  }

  /** Call at the end of the rAF callback. */
  frameEnd(racing: boolean): void {
    this.cpu.push(performance.now() - this.frameStart);
    const now = performance.now();
    if (now - this.windowStart < 5000) return;
    this.windowStart = now;
    const iv = this.intervals, cpu = this.cpu, gpu = this.gpu.samples;
    const avgIv = iv.reduce((a, b) => a + b, 0) / Math.max(1, iv.length);
    const r = this.view.renderer;
    const info = r.info.render;
    this.latest = {
      fps: r1(1000 / Math.max(1, avgIv)),
      frameP50: r1(pct(iv, 0.5)),
      frameP95: r1(pct(iv, 0.95)),
      longFrames: iv.filter((x) => x > 50).length,
      jsAvg: r1(cpu.reduce((a, b) => a + b, 0) / Math.max(1, cpu.length)),
      jsP95: r1(pct(cpu, 0.95)),
      gpuAvg: gpu.length ? r1(gpu.reduce((a, b) => a + b, 0) / gpu.length) : null,
      gpuP95: gpu.length ? r1(pct(gpu, 0.95)) : null,
      calls: info.calls,
      triangles: info.triangles,
      programs: r.info.programs?.length ?? 0,
      canvas: `${r.domElement.width}x${r.domElement.height}`,
      pixelRatio: r1(r.getPixelRatio() * 100) / 100,
      quality: this.view.quality.level,
      shadows: r.shadowMap.enabled,
    };
    this.intervals = [];
    this.cpu = [];
    this.gpu.samples = [];
    if (racing && this.enabled) post({ type: "perf", ...this.latest, ...this.extra() });
  }
}

/* ── on-device performance test ─────────────────────────────────────────── */

interface Variant {
  name: string;
  apply: (v: SceneView) => () => void; // returns undo
}

const hideNamed = (v: SceneView, names: string[]) => {
  const hidden: THREE.Object3D[] = [];
  v.scene.traverse((o) => {
    if (names.includes(o.name) && o.visible) {
      o.visible = false;
      hidden.push(o);
    }
  });
  return () => hidden.forEach((o) => (o.visible = true));
};

const setScale = (v: SceneView, f: number) => {
  const r = v.renderer;
  const pr = r.getPixelRatio();
  const size = r.getSize(new THREE.Vector2());
  r.setPixelRatio(pr * f);
  r.setSize(size.x, size.y, false);
  return () => {
    r.setPixelRatio(pr);
    r.setSize(size.x, size.y, false);
  };
};

const VARIANTS: Variant[] = [
  { name: "baseline", apply: () => () => {} },
  {
    name: "no shadows",
    apply: (v) => {
      const was = v.renderer.shadowMap.enabled;
      v.setShadows(false);
      return () => v.setShadows(was);
    },
  },
  { name: "resolution 50%", apply: (v) => setScale(v, 0.5) },
  { name: "resolution 25%", apply: (v) => setScale(v, 0.25) },
  { name: "no terrain", apply: (v) => hideNamed(v, ["terrain-far", "terrain-inner"]) },
  { name: "no trees", apply: (v) => hideNamed(v, ["tree-foliage", "tree-trunks"]) },
  { name: "no grass/mountains/clouds", apply: (v) => hideNamed(v, ["grass", "mtn-near", "mtn-mid", "mtn-far", "cloud-inst", "clouds"]) },
  {
    name: "unlit materials",
    apply: (v) => {
      const m = new THREE.MeshBasicMaterial({ color: 0x8a8f78 });
      v.scene.overrideMaterial = m;
      return () => {
        v.scene.overrideMaterial = null;
        m.dispose();
      };
    },
  },
  {
    name: "everything off (car + road only)",
    apply: (v) => {
      const a = hideNamed(v, ["terrain-far", "terrain-inner", "tree-foliage", "tree-trunks", "grass", "mtn-near", "mtn-mid", "mtn-far", "cloud-inst", "clouds"]);
      const was = v.renderer.shadowMap.enabled;
      v.setShadows(false);
      return () => {
        a();
        v.setShadows(was);
      };
    },
  },
];

/** Runs every variant for ~4 s (1 s settle + 3 s measure). Resolves with the results. */
export async function runPerfTest(
  view: SceneView,
  onProgress: (msg: string) => void
): Promise<{ name: string; fps: number; frameMs: number; gpuMs: number | null }[]> {
  const results: { name: string; fps: number; frameMs: number; gpuMs: number | null }[] = [];
  const gpu = view.perf?.gpu;
  view.adaptive.paused = true;
  for (let i = 0; i < VARIANTS.length; i++) {
    const vr = VARIANTS[i];
    onProgress(`Performance test ${i + 1}/${VARIANTS.length}: ${vr.name}`);
    const undo = vr.apply(view);
    await new Promise((r) => setTimeout(r, 1000));
    const frames: number[] = [];
    if (gpu) gpu.samples = [];
    let last = performance.now();
    const end = last + 3000;
    await new Promise<void>((resolve) => {
      const tick = (t: number) => {
        frames.push(t - last);
        last = t;
        if (t < end) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    undo();
    const avg = frames.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, frames.length - 1);
    const g = gpu?.samples ?? [];
    results.push({
      name: vr.name,
      fps: r1(1000 / avg),
      frameMs: r1(avg),
      gpuMs: g.length ? r1(g.reduce((a, b) => a + b, 0) / g.length) : null,
    });
  }
  view.adaptive.paused = false;
  post({ type: "perftest", results, device: deviceInfo(), quality: view.quality, canvas: `${view.renderer.domElement.width}x${view.renderer.domElement.height}` });
  return results;
}
