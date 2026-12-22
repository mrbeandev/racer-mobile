import type { CtlInputMsg, ServerMsg } from "@racer/shared";
import { stepSteer, type DriveInput } from "../input.js";
import { steerRate } from "../settings.js";
import { GameSocket } from "./socket.js";
import { DirectLink } from "./rtc.js";

const KEY = "racer-phone-pair";
/** No message for this long: the phone is gone, let go of everything. */
const STALE_MS = 600;

/** Game-page side of the phone controller: pairing, connection, latest input. */
export class PhoneLink {
  code = "";
  connected = false;
  onChange: () => void = () => {};
  private key = "";
  private started = false;
  private last: CtlInputMsg | null = null;
  private lastAt = 0;
  private steer = 0;
  private readonly socket = new GameSocket();
  private readonly link = new DirectLink(
    (data) => this.socket.send({ t: "rtc", data }),
    (data) => { try { this.take(JSON.parse(data) as CtlInputMsg); } catch { /* ignore */ } },
    () => this.onChange()
  );

  get direct(): boolean {
    return this.link.open;
  }

  /** Get a code and wait for a phone. Safe to call again. */
  start(): void {
    if (this.started) return;
    this.started = true;
    try {
      const s = JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as { code?: string; key?: string };
      this.code = s.code ?? "";
      this.key = s.key ?? "";
    } catch { /* new code */ }
    this.socket.on((m) => this.receive(m));
    this.socket.stayConnected(
      () => this.socket.send({ t: "pair", code: this.code || undefined, key: this.key || undefined }),
      () => { this.connected = false; this.onChange(); }
    );
  }

  private receive(m: ServerMsg): void {
    if (m.t === "pairCode") {
      this.code = m.code;
      this.key = m.key;
      try { sessionStorage.setItem(KEY, JSON.stringify({ code: m.code, key: m.key })); } catch { /* ignore */ }
      this.onChange();
    } else if (m.t === "ctlStatus") {
      this.connected = m.connected;
      this.last = null; // a new phone page counts its messages from its own clock
      this.onChange();
    } else if (m.t === "ctl_input") this.take(m);
    else if (m.t === "rtc") this.link.receive(m.data);
  }

  private take(m: CtlInputMsg): void {
    // inputs arrive on both paths: the slower copy is old news
    if (this.last && m.n <= this.last.n) return;
    this.last = m;
    this.lastAt = performance.now();
  }

  /** Current phone input; buttons ramp exactly like keyboard steering. */
  sample(dt: number): DriveInput {
    const m = this.last && performance.now() - this.lastAt < STALE_MS ? this.last : null;
    this.steer = m?.analog ? m.steer : stepSteer(this.steer, m?.steer ?? 0, dt * steerRate());
    return {
      steer: this.steer, throttle: m?.throttle ?? 0, brake: m?.brake ?? 0,
      handbrake: !!m?.handbrake, nitro: !!m?.nitro, reset: !!m?.reset,
    };
  }

  /** Buzz the phone (ms). */
  rumble(ms: number): void {
    this.link.send(String(Math.round(ms)));
  }
}
