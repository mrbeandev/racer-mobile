// Procedural racing music (Web Audio, no audio files).
//
// A small step sequencer (16th notes) drives synth voices: kick / snare / hats,
// bass, pad, plucked arpeggio and e-piano. Everything goes through one bus with
// kick-ducking and a gentle compressor so it stays smooth, never harsh.
//
// Three tracks, rotated each race. In the menu only the calm layers play
// (pad, soft bass, light arp); when the race starts the drums and driving bass
// enter on the next beat.
import { hash2D } from "@racer/shared";

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Release helper: disconnect a source and its nodes once it has finished. */
function end(src: AudioScheduledSourceNode, ...nodes: AudioNode[]): void {
  src.onended = () => {
    src.disconnect();
    for (const n of nodes) n.disconnect();
  };
}

interface Track {
  name: string;
  bpm: number;
  /** 0..0.3: delay applied to odd 16ths (shuffle). */
  swing: number;
  /** Schedule everything for one 16th step. sx = seconds per 16th. */
  play(m: MusicEngine, bar: number, s: number, t: number, sx: number): void;
}

const BASE_LEVEL = 0.42;
const MENU_LEVEL = 0.8; // relative to race level

export class MusicEngine {
  private drumBus: GainNode;
  private duckGain: GainNode;
  private delay: DelayNode;
  private delaySend: GainNode;
  private level: GainNode;
  private noise: AudioBuffer;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextT = 0;
  private stepIdx = 0;
  private trackIdx = 0;
  private pendingTrack = -1;
  private pendingRacing: boolean | null = null;
  racing = false;
  private running = false;

  constructor(private ctx: BaseAudioContext, dest: AudioNode) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    comp.connect(this.level);
    this.level.connect(dest);

    this.drumBus = ctx.createGain();
    this.drumBus.connect(comp);
    this.duckGain = ctx.createGain(); // sidechain-style pump on every kick
    this.duckGain.connect(comp);

    // dotted-eighth echo for the arp / melody (kept out of the duck)
    this.delay = ctx.createDelay(1.5);
    this.delay.delayTime.value = 0.4;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2200;
    const wet = ctx.createGain();
    wet.gain.value = 0.3;
    this.delaySend = ctx.createGain();
    this.delaySend.connect(this.delay);
    this.delay.connect(lp);
    lp.connect(fb);
    fb.connect(this.delay);
    lp.connect(wet);
    wet.connect(comp);

    const n = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
    const d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = n;
    this.applyTrack(0);
  }

  static readonly TRACK_NAMES = ["Night Drive", "Apex", "Golden Hour"];
  get trackName(): string {
    return TRACKS[this.trackIdx].name;
  }

  /* ── transport ─────────────────────────────────────────── */

  start(): void {
    if (this.running) return;
    this.running = true;
    this.stepIdx = 0;
    this.nextT = this.ctx.currentTime + 0.1;
    this.level.gain.cancelScheduledValues(this.ctx.currentTime);
    this.level.gain.setTargetAtTime(this.targetLevel(), this.ctx.currentTime, 0.4);
    this.timer = setInterval(() => this.tick(), 40);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.level.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
  }

  /** Calm menu mix (false) or full race mix (true); switches on the next beat. */
  setRacing(on: boolean): void {
    if (on === this.racing && this.pendingRacing === null) return;
    this.pendingRacing = on;
    this.level.gain.setTargetAtTime(
      BASE_LEVEL * (on ? 1 : MENU_LEVEL),
      this.ctx.currentTime,
      0.5
    );
  }

  /** Switch to the next track at the next bar. */
  nextTrack(): string {
    this.pendingTrack = (this.trackIdx + 1) % TRACKS.length;
    return TRACKS[this.pendingTrack].name;
  }

  private targetLevel(): number {
    return BASE_LEVEL * (this.racing ? 1 : MENU_LEVEL);
  }

  private applyTrack(i: number): void {
    this.trackIdx = i;
    // dotted eighth at this tempo
    this.delay.delayTime.value = (60 / TRACKS[i].bpm) * 0.75;
  }

  private tick(): void {
    const now = this.ctx.currentTime;
    // tab was throttled / suspended: don't fire a burst of stale steps
    if (this.nextT < now - 0.15) this.nextT = now + 0.05;
    while (this.nextT < now + 0.25) {
      this.step(this.nextT);
    }
  }

  /** Schedule one step at base time t and advance the clock. */
  private step(t: number): void {
    const s = this.stepIdx % 16;
    const bar = Math.floor(this.stepIdx / 16);
    if (s === 0 && this.pendingTrack >= 0) {
      this.applyTrack(this.pendingTrack);
      this.pendingTrack = -1;
    }
    if (s % 4 === 0 && this.pendingRacing !== null) {
      this.racing = this.pendingRacing;
      this.pendingRacing = null;
    }
    const tr = TRACKS[this.trackIdx];
    const sx = 60 / tr.bpm / 4;
    tr.play(this, bar, s, t + (s % 2 === 1 ? tr.swing * sx : 0), sx);
    this.stepIdx++;
    this.nextT = t + sx;
  }

  /** Offline rendering for tests: schedule `bars` bars of a track. */
  renderOffline(trackIdx: number, bars: number, racing: boolean): void {
    this.applyTrack(trackIdx);
    this.racing = racing;
    this.level.gain.value = BASE_LEVEL * (racing ? 1 : MENU_LEVEL);
    const tr = TRACKS[trackIdx];
    const sx = 60 / tr.bpm / 4;
    for (let i = 0; i < bars * 16; i++) {
      const s = i % 16;
      const t = 0.05 + i * sx;
      tr.play(this, Math.floor(i / 16), s, t + (s % 2 === 1 ? tr.swing * sx : 0), sx);
    }
  }

  /* ── voices ────────────────────────────────────────────── */

  private duck(t: number): void {
    const g = this.duckGain.gain;
    g.setValueAtTime(0.4, t);
    g.linearRampToValueAtTime(1, t + 0.22);
  }

  private noiseSrc(t: number, dur: number): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.start(t, Math.random() * 1.4);
    src.stop(t + dur);
    return src;
  }

  kick(t: number, v = 1): void {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.85 * v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    o.connect(g);
    g.connect(this.drumBus);
    o.start(t);
    o.stop(t + 0.36);
    end(o, g);
    this.duck(t);
  }

  snare(t: number, v = 1): void {
    const c = this.ctx;
    const n = this.noiseSrc(t, 0.2);
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2000;
    bp.Q.value = 0.7;
    const g = c.createGain();
    g.gain.setValueAtTime(0.3 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    n.connect(bp);
    bp.connect(g);
    g.connect(this.drumBus);
    end(n, bp, g);
    const o = c.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const og = c.createGain();
    og.gain.setValueAtTime(0.18 * v, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(og);
    og.connect(this.drumBus);
    o.start(t);
    o.stop(t + 0.12);
    end(o, og);
  }

  hat(t: number, v = 1, open = false): void {
    const c = this.ctx;
    const dur = open ? 0.2 : 0.05;
    const n = this.noiseSrc(t, dur + 0.02);
    const hp = c.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7000;
    const g = c.createGain();
    g.gain.setValueAtTime(0.09 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(hp);
    hp.connect(g);
    g.connect(this.drumBus);
    end(n, hp, g);
  }

  bass(t: number, midi: number, dur: number, v = 1, bright = 0.5): void {
    const c = this.ctx;
    const f = mtof(midi);
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = f;
    const sub = c.createOscillator();
    sub.type = "sine";
    sub.frequency.value = f;
    const subG = c.createGain();
    subG.gain.value = 0.6;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(220 + bright * 900, t);
    lp.frequency.exponentialRampToValueAtTime(170 + bright * 200, t + 0.2);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.26 * v, t + 0.012);
    g.gain.setValueAtTime(0.26 * v, t + Math.max(0.02, dur - 0.04));
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(lp);
    lp.connect(g);
    sub.connect(subG);
    subG.connect(g);
    g.connect(this.duckGain);
    o.start(t);
    sub.start(t);
    o.stop(t + dur + 0.02);
    sub.stop(t + dur + 0.02);
    end(o, lp, g);
    end(sub, subG);
  }

  pad(t: number, notes: number[], dur: number, v = 1): void {
    const c = this.ctx;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1000;
    lp.Q.value = 0.3;
    const g = c.createGain();
    const peak = 0.17 * v;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.45);
    g.gain.setValueAtTime(peak, t + dur);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.6);
    lp.connect(g);
    g.connect(this.duckGain);
    const per = 1 / (notes.length * 2);
    const oscs: OscillatorNode[] = [];
    for (const n of notes) {
      for (const det of [-7, 7]) {
        const o = c.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = mtof(n);
        o.detune.value = det;
        const og = c.createGain();
        og.gain.value = per;
        o.connect(og);
        og.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.65);
        end(o, og);
        oscs.push(o);
      }
    }
    // free the shared filter/gain once the last oscillator has finished
    const last = oscs[oscs.length - 1];
    const prev = last.onended;
    last.onended = (e) => {
      (prev as ((e: Event) => void) | null)?.(e);
      lp.disconnect();
      g.disconnect();
    };
  }

  pluck(t: number, midi: number, dur: number, v = 1, bright = 1, send = 0.5): void {
    const c = this.ctx;
    const f = mtof(midi);
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 0.8;
    lp.frequency.setValueAtTime(400 + 2400 * bright, t);
    lp.frequency.exponentialRampToValueAtTime(500, t + 0.2);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.12 * v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    lp.connect(g);
    g.connect(this.duckGain);
    const s = c.createGain();
    s.gain.value = send;
    g.connect(s);
    s.connect(this.delaySend);
    for (const det of [-9, 9]) {
      const o = c.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = f;
      o.detune.value = det;
      const og = c.createGain();
      og.gain.value = 0.5;
      o.connect(og);
      og.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
      end(o, og);
    }
    const stop = c.createOscillator(); // keeps the shared chain alive until the tail ends
    stop.frequency.value = 0;
    stop.connect(c.createGain());
    stop.start(t);
    stop.stop(t + dur + 0.06);
    end(stop, lp, g, s);
  }

  tine(t: number, midi: number, dur: number, v = 1): void {
    const c = this.ctx;
    const f = mtof(midi);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.11 * v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    g.connect(this.duckGain);
    const make = (mult: number, level: number, decay: number, type: OscillatorType) => {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = f * mult;
      const og = c.createGain();
      og.gain.setValueAtTime(level, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + decay);
      o.connect(og);
      og.connect(g);
      o.start(t);
      o.stop(t + dur + 0.05);
      return { o, og };
    };
    const a = make(1, 1, dur, "sine");
    const b = make(2.003, 0.35, Math.min(dur, 0.5), "sine");
    const d = make(0.5, 0.25, dur, "triangle");
    end(a.o, a.og);
    end(b.o, b.og);
    end(d.o, d.og, g);
  }
}

/* ═══════════════════════════════ tracks ═══════════════════════════════ */

const chordNote = (ch: number[], i: number) => ch[i % ch.length] + 12 * Math.floor(i / ch.length);

// 1. Night Drive: 118 BPM synthwave, Am - F - C - G
const A_CH = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]];
const A_RT = [45, 41, 48, 43];
const A_ARP = [0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2, 3, 2, 1, 2];
const nightDrive: Track = {
  name: "Night Drive",
  bpm: 118,
  swing: 0,
  play(m, bar, s, t, sx) {
    const b = bar % 4;
    const ch = A_CH[b];
    const rt = A_RT[b];
    const hi = bar % 8 >= 4 ? 12 : 0;
    if (s === 0) m.pad(t, ch, sx * 16, 1);
    const arpNote = chordNote(ch, A_ARP[s]) + 12 + hi;
    if (m.racing) {
      if (s % 2 === 0) m.bass(t, rt + (s === 6 || s === 14 ? 12 : 0), sx * 1.7, s % 4 === 0 ? 1 : 0.8, 0.5);
      if (s % 4 === 0) m.kick(t, 1);
      if (s === 4 || s === 12) m.snare(t, 0.9);
      if (s % 4 === 2) m.hat(t, 0.55, true);
      else if (s % 2 === 1) m.hat(t, 0.18);
      if (b === 3 && s >= 13) m.snare(t, 0.35 + (s - 12) * 0.15);
      m.pluck(t, arpNote, sx * 1.6, s % 4 === 0 ? 0.9 : 0.6, 0.8 + (hi ? 0.3 : 0));
    } else {
      if (s === 0 || s === 8) m.bass(t, rt, sx * 7, 0.5, 0.2);
      if (s % 2 === 0) m.pluck(t, arpNote, sx * 2.4, 0.45, 0.5, 0.6);
    }
  },
};

// 2. Apex: 138 BPM driving electro, Em - C - G - D
const B_CH = [[52, 55, 59], [48, 52, 55], [55, 59, 62], [50, 54, 57]];
const B_RT = [40, 36, 43, 38];
const B_ARP = [0, 1, 2, 1, 0, 1, 2, 4, 3, 2, 1, 2, 0, 1, 2, 1];
const apex: Track = {
  name: "Apex",
  bpm: 138,
  swing: 0,
  play(m, bar, s, t, sx) {
    const b = bar % 4;
    const ch = B_CH[b];
    const rt = B_RT[b];
    if (s === 0) m.pad(t, ch.map((n) => n + 12), sx * 16, 0.9);
    const arpNote = chordNote(ch, B_ARP[s]) + 24;
    if (m.racing) {
      if (s === 0 || s === 3 || s === 6 || s === 8 || s === 11 || s === 14)
        m.bass(t, rt + (s === 6 || s === 14 ? 12 : 0), sx * 1.4, s === 0 ? 1 : 0.8, 0.7);
      if (s % 4 === 0 || s === 10) m.kick(t, s === 10 ? 0.7 : 1);
      if (s === 4 || s === 12) m.snare(t, 1);
      m.hat(t, s % 4 === 2 ? 0.5 : 0.22, s === 14);
      if (b === 3 && s >= 13) m.snare(t, 0.35 + (s - 12) * 0.15);
      if (s === 0 || s === 6 || s === 10) for (const n of ch) m.pluck(t, n + 24, sx * 1.5, 0.45, 0.7, 0.25);
      if (s % 2 === 0) m.pluck(t, arpNote, sx * 1.3, 0.5, 0.9, 0.4);
    } else {
      if (s === 0 || s === 8) m.bass(t, rt, sx * 7, 0.5, 0.2);
      if (s % 4 === 0) m.pluck(t, arpNote, sx * 3, 0.4, 0.5, 0.6);
    }
  },
};

// 3. Golden Hour: 96 BPM laid-back, Fmaj7 - Em7 - Dm7 - Cmaj7
const C_CH = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]];
const C_RT = [41, 40, 38, 48];
const C_SCALE = [72, 74, 76, 79, 81, 84]; // C major pentatonic
const goldenHour: Track = {
  name: "Golden Hour",
  bpm: 96,
  swing: 0.12,
  play(m, bar, s, t, sx) {
    const b = bar % 4;
    const ch = C_CH[b];
    const rt = C_RT[b];
    if (s === 0) m.pad(t, ch, sx * 16, 0.8);
    if (s === 0) for (const n of ch) m.tine(t, n + 12, sx * 7, 0.7);
    if (s === 6 || s === 10) for (const n of ch.slice(1)) m.tine(t, n + 12, sx * 3, 0.5);
    if (m.racing) {
      if (s === 0) m.bass(t, rt, sx * 6, 1, 0.3);
      if (s === 10) m.bass(t, rt + 7, sx * 2.5, 0.8, 0.3);
      if (s === 0 || s === 7 || s === 10) m.kick(t, s === 0 ? 0.9 : 0.6);
      if (s === 4 || s === 12) m.snare(t, 0.55);
      if (s % 2 === 0) m.hat(t, s % 4 === 0 ? 0.4 : 0.28);
      if (s % 2 === 0 && hash2D((bar % 8) * 16 + s, 11, 3) < 0.4) {
        const n = C_SCALE[Math.floor(hash2D((bar % 8) * 16 + s, 12, 3) * C_SCALE.length)];
        m.pluck(t, n, sx * 2.5, 0.55, 0.45, 0.7);
      }
    } else {
      if (s === 0) m.bass(t, rt, sx * 12, 0.5, 0.2);
      if (s % 4 === 2 && hash2D((bar % 8) * 16 + s, 11, 5) < 0.3) {
        const n = C_SCALE[Math.floor(hash2D((bar % 8) * 16 + s, 12, 5) * C_SCALE.length)];
        m.pluck(t, n, sx * 3, 0.4, 0.4, 0.7);
      }
    }
  },
};

const TRACKS: Track[] = [nightDrive, apex, goldenHour];

// inspection tooling (tools/musictest.mjs renders tracks offline)
if (typeof window !== "undefined") {
  (window as unknown as { __MusicEngine?: typeof MusicEngine }).__MusicEngine = MusicEngine;
}
