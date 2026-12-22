// Synthesized race audio — no audio files, everything from Web Audio nodes.
//
// Continuous layers (engine, tyre squeal, wind) are built once in unlock() and
// then only ramped with setTargetAtTime — nothing is re-created per frame.
// One-shots (impact, beeps, chime) create short-lived nodes and disconnect
// them on ended. All entry points are no-ops until unlock() has run (browsers
// require a user gesture) or when the AudioContext is unavailable.

import { MusicEngine } from "./music.js";
import { gearbox } from "../game/gearbox.js";
import { onSettings, settings } from "../settings.js";

const LS_KEY = "racer-sound";
const LS_MUSIC = "racer-music";
const MASTER_GAIN = 0.8;
const MUSIC_GAIN = 1; // at the default music volume (0.8) this is the original mix

export interface SoundFrame {
  /** Local car speed, m/s (any sign). */
  speed: number;
  /** Throttle 0..1 (last sent input; 0 when not racing). */
  throttle: number;
  /** Nitro currently applied. */
  boosting: boolean;
  /** Tyre slip 0..1 (drives the squeal). */
  slip: number;
  /** Race is live; false => quiet engine idle. */
  racing: boolean;
}

function loadEnabled(): boolean {
  try {
    return localStorage.getItem(LS_KEY) !== "0";
  } catch {
    return true; // storage blocked (private mode etc.) — default on
  }
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  /** Mute switch for everything. */
  private out: GainNode | null = null;
  /** Effects bus. */
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  // continuous layers (created once in build())
  private engOsc1: OscillatorNode | null = null; // sawtooth
  private engOsc2: OscillatorNode | null = null; // square, one octave down
  private engFilter: BiquadFilterNode | null = null;
  private engGain: GainNode | null = null;
  private squealGain: GainNode | null = null;
  private windGain: GainNode | null = null;

  private _enabled = loadEnabled();
  private music: MusicEngine | null = null;
  private _musicOn = ((): boolean => {
    try {
      return localStorage.getItem(LS_MUSIC) !== "0";
    } catch {
      return true;
    }
  })();

  /** Master mute, persisted in localStorage["racer-sound"]. */
  setEnabled(on: boolean): void {
    this._enabled = on;
    try {
      localStorage.setItem(LS_KEY, on ? "1" : "0");
    } catch {
      // ignore (private mode)
    }
    if (this.ctx && this.out) {
      this.out.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.02);
    }
  }

  get enabled(): boolean {
    return this._enabled;
  }

  /** Background music on/off (separate from the master mute), persisted. */
  get musicEnabled(): boolean {
    return this._musicOn;
  }

  setMusicEnabled(on: boolean): void {
    this._musicOn = on;
    try {
      localStorage.setItem(LS_MUSIC, on ? "1" : "0");
    } catch {
      // ignore (private mode)
    }
    if (on) this.music?.start();
    else this.music?.stop();
  }

  /** Calm menu mix (false) or full race mix (true). */
  musicRacing(on: boolean): void {
    this.music?.setRacing(on);
  }

  /** Rotate to the next tune (applies at the next bar); returns its name. */
  nextTrack(): string {
    return this.music?.nextTrack() ?? "";
  }

  /** Create/resume the AudioContext (needs a user gesture). Safe to call often. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const w = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return;
    let ctx: AudioContext;
    try {
      ctx = new Ctor();
    } catch {
      return;
    }
    this.ctx = ctx;
    this.build(ctx);
    if (ctx.state === "suspended") void ctx.resume();
  }

  /** Per-frame continuous mix for the local car. */
  update(s: SoundFrame, _dt: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.engOsc1 || !this.engOsc2 || !this.engFilter || !this.engGain) return;
    if (!this.squealGain || !this.windGain) return;
    // (_dt is unused: all smoothing happens inside Web Audio via setTargetAtTime.)
    const t = ctx.currentTime;
    const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const throttle = clamp01(s.throttle || 0);
    const boosting = !!s.boosting;

    // Shared simulated gearbox (same gears as the HUD tach): rpm 0.25..1 within the gear.
    const { frac } = gearbox(Math.abs(s.speed) * 3.6);
    const rpm = s.racing ? Math.min(1, 0.25 + 0.75 * frac) : 0.2; // quiet idle

    const pitch = boosting ? 1.08 : 1; // nitro: slight lift
    // lower, narrower pitch range and slower glide => smooth, unobtrusive revs
    const freq = (48 + rpm * 105) * pitch;
    this.engOsc1.frequency.setTargetAtTime(freq, t, 0.12);
    this.engOsc2.frequency.setTargetAtTime(freq / 2, t, 0.12);
    this.engFilter.frequency.setTargetAtTime(260 + throttle * 650 + rpm * 450, t, 0.15);
    const engVol = s.racing ? 0.055 + throttle * 0.08 + (boosting ? 0.025 : 0) : 0; // silent in menus
    this.engGain.gain.setTargetAtTime(engVol, t, 0.15);

    // Tyre squeal (band-passed noise) and wind/road (low-passed noise).
    this.squealGain.gain.setTargetAtTime(clamp01(s.slip || 0) * 0.12, t, 0.06);
    this.windGain.gain.setTargetAtTime(Math.min(1, Math.abs(s.speed) / 40) * 0.05, t, 0.1);
  }

  /** One-shot collision thud. strength 0..1. */
  impact(strength: number): void {
    const ctx = this.ctx;
    const master = this.master;
    const buf = this.noiseBuf;
    if (!ctx || !master || !buf) return;
    const amp = 0.35 * Math.min(1, Math.max(0, strength));
    if (amp < 0.005) return;
    const t = ctx.currentTime;
    const dur = 0.25;

    const env = ctx.createGain();
    env.gain.setValueAtTime(amp, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    env.connect(master);

    // noise burst through a 300 Hz lowpass
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(300, t);
    noise.connect(lp);
    lp.connect(env);
    noise.start(t);
    noise.stop(t + dur);

    // low sine thump, pitch dropping 70 -> 40 Hz
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(70, t);
    osc.frequency.exponentialRampToValueAtTime(40, t + dur);
    osc.connect(env);
    osc.start(t);
    osc.stop(t + dur);

    noise.onended = () => {
      noise.disconnect();
      lp.disconnect();
      env.disconnect();
    };
    osc.onended = () => osc.disconnect();
  }

  /** Countdown beep; the final "GO" is higher and longer. */
  countdownBeep(final: boolean): void {
    this.tone(final ? 987.8 : 659.3, final ? 0.45 : 0.15, 0, 0.25);
  }

  /** Two-note pleasant chime on a completed lap (A5 -> E6). */
  lapChime(): void {
    this.tone(880, 0.16, 0, 0.2);
    this.tone(1318.5, 0.34, 0.13, 0.2);
  }

  /** Short sine blip with fast attack / exponential decay. */
  private tone(freq: number, dur: number, delay: number, peak: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.012); // fast attack
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur); // exp decay
    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
  }

  /** Build the permanent node graph once. */
  private build(ctx: AudioContext): void {
    const master = ctx.createGain();
    const musicBus = ctx.createGain();
    const out = ctx.createGain();
    out.gain.value = this._enabled ? 1 : 0;
    master.connect(out);
    musicBus.connect(out);
    out.connect(ctx.destination);
    this.master = master;
    this.musicBus = musicBus;
    this.out = out;
    const mix = () => {
      master.gain.setTargetAtTime(MASTER_GAIN * settings.effectsVolume, ctx.currentTime, 0.03);
      musicBus.gain.setTargetAtTime(MUSIC_GAIN * settings.musicVolume, ctx.currentTime, 0.03);
    };
    master.gain.value = MASTER_GAIN * settings.effectsVolume;
    musicBus.gain.value = MUSIC_GAIN * settings.musicVolume;
    onSettings(mix);

    // shared 1 s white-noise buffer
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.noiseBuf = noise;

    // engine: sawtooth + square (octave down) -> lowpass -> gain -> master
    // Soft, rounded engine voice: a custom wave with only a few decaying low
    // harmonics (no buzzy saw/square edges) plus a slightly detuned triangle
    // sub an octave down for a warm, subtle rumble.
    const harm = [0, 1, 0.55, 0.32, 0.18, 0.09, 0.04];
    const wave = ctx.createPeriodicWave(new Float32Array(harm.length), new Float32Array(harm));
    const osc1 = ctx.createOscillator();
    osc1.setPeriodicWave(wave);
    const osc2 = ctx.createOscillator();
    osc2.type = "triangle";
    osc2.detune.value = 6;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = "lowpass";
    engFilter.frequency.value = 300;
    engFilter.Q.value = 0.6;
    const engGain = ctx.createGain();
    engGain.gain.value = 0; // silent until the race starts (was a constant hum in the menus)
    osc1.connect(engFilter);
    osc2.connect(engFilter);
    engFilter.connect(engGain);
    engGain.connect(master);
    osc1.start();
    osc2.start();
    this.engOsc1 = osc1;
    this.engOsc2 = osc2;
    this.engFilter = engFilter;
    this.engGain = engGain;

    // tyre squeal: looping noise -> bandpass 1800 Hz Q 3 -> gain
    const squeal = ctx.createBufferSource();
    squeal.buffer = noise;
    squeal.loop = true;
    const squealFilter = ctx.createBiquadFilter();
    squealFilter.type = "bandpass";
    squealFilter.frequency.value = 1800;
    squealFilter.Q.value = 3;
    const squealGain = ctx.createGain();
    squealGain.gain.value = 0;
    squeal.connect(squealFilter);
    squealFilter.connect(squealGain);
    squealGain.connect(master);
    squeal.start();
    this.squealGain = squealGain;

    // wind/road: looping noise -> lowpass 500 Hz -> gain
    const wind = ctx.createBufferSource();
    wind.buffer = noise;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = "lowpass";
    windFilter.frequency.value = 500;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    wind.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    wind.start();
    this.windGain = windGain;

    // background music (menu = calm layers, race = full mix)
    this.music = new MusicEngine(ctx, musicBus);
    if (this._musicOn) this.music.start();
  }
}