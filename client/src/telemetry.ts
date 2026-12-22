/**
 * Local telemetry: rolling client-side diagnostics for tuning and debugging.
 * Kept in memory + localStorage; inspect via window.__telemetry in devtools.
 */
export interface TelemetrySample {
  t: number;
  fps: number;
  snapshotHz: number;
  inputHz: number;
  carX: number;
  carZ: number;
  carSpeed: number;
  distToCenter: number;
  lap: number;
  pos: number;
}

const RING = 600; // ~10 min at 1 Hz summaries

class Telemetry {
  samples: TelemetrySample[] = [];
  private frames = 0;
  private snaps = 0;
  private inputs = 0;
  private lastSecond = performance.now();

  frame() {
    this.frames++;
  }
  snapshot() {
    this.snaps++;
  }
  input() {
    this.inputs++;
  }

  /** Call once per second with the latest known car state. */
  second(distToCenter: number, car: { x: number; z: number; speed: number; lap: number; pos: number }) {
    const now = performance.now();
    const dt = (now - this.lastSecond) / 1000;
    this.lastSecond = now;
    if (dt <= 0) return;
    const s: TelemetrySample = {
      t: Math.round(now),
      fps: Math.round(this.frames / dt),
      snapshotHz: Math.round(this.snaps / dt),
      inputHz: Math.round(this.inputs / dt),
      carX: Math.round(car.x * 10) / 10,
      carZ: Math.round(car.z * 10) / 10,
      carSpeed: Math.round(car.speed * 10) / 10,
      distToCenter: Math.round(distToCenter * 10) / 10,
      lap: car.lap,
      pos: car.pos,
    };
    this.samples.push(s);
    if (this.samples.length > RING) this.samples.shift();
    this.frames = this.snaps = this.inputs = 0;
    try {
      localStorage.setItem("racer-telemetry", JSON.stringify(this.samples.slice(-120)));
    } catch {
      /* storage full/blocked: ignore */
    }
  }

  dump(): TelemetrySample[] {
    return this.samples;
  }
}

export const telemetry = new Telemetry();

if (typeof window !== "undefined") {
  (window as unknown as { __telemetry?: Telemetry }).__telemetry = telemetry;
}