import "@fontsource/roboto-condensed/400.css";
import "@fontsource/roboto-condensed/700.css";
import "@fontsource/roboto/latin-500.css";
import "@fontsource/roboto/latin-700.css";
import { gearbox } from "../game/gearbox.js";
import { icon } from "./icons.js";
import { buttonScale, onSettings, settings } from "../settings.js";

// The race HUD is laid out in the pixels of the reference picture (2000 x 1125,
// tools/ref.webp) and scaled as a whole to the screen (applyLayout).
const REF_W = 2000, REF_H = 1125, EDGE = 52;
const FONT = "Roboto, 'Roboto Condensed', sans-serif";
const PANEL = "background:rgba(70,82,95,.9);border-radius:10px;color:#fff;box-sizing:border-box;text-shadow:0 2px 5px rgba(20,26,34,.35);";
const LABEL = "font-size:25px;font-weight:500;line-height:30px;color:rgba(255,255,255,.62);";
const DIM = "color:rgba(255,255,255,.8)";
const ACCENT = "#e8a13a";
const DLG_BTN =
  "display:inline-flex;align-items:center;gap:8px;padding:11px 20px;border:0;border-radius:10px;color:#fff;cursor:pointer;" +
  "font:700 17px 'Roboto Condensed','Arial Narrow',sans-serif;text-transform:uppercase;letter-spacing:.5px";
const MINI_W = 330, MINI_H = 300;
/** Minimap scale (reference pixels per metre) and how much road it shows. */
const MINI_SCALE = 1.05, MINI_AHEAD_M = 230, MINI_BEHIND_M = 110, MINI_FADE_M = 45;
const DIAL_W = 350, DIAL_H = 290;

export interface RaceHudState {
  speedMs: number;
  lap: number;
  laps: number;
  pos: number;
  count: number;
  timeMs: number;
  bestLapMs: number;
  cp: number;
  cpTotal: number;
  nitro: number;
  boosting: boolean;
  board: { rank: number; name: string; isMe: boolean; gapMs: number; offline?: boolean }[];
  cars: { id?: string; color?: string; x: number; z: number; isMe: boolean; heading?: number; prog?: number }[];
}

/* ── helpers ─────────────────────────────────────────────── */

export function fmtTime(ms: number): string {
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const cs = Math.floor((total % 1000) / 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function setupCanvas(
  cv: HTMLCanvasElement,
  cssW: number,
  cssH: number
): CanvasRenderingContext2D {
  // HUD canvases: 1.5x is sharp enough and halves raster work on 2-3x phone screens
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const w = Math.round(cssW * dpr);
  const h = Math.round(cssH * dpr);
  if (cv.width !== w || cv.height !== h) {
    cv.width = w;
    cv.height = h;
  }
  cv.style.width = cssW + "px";
  cv.style.height = cssH + "px";
  const ctx = cv.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** Results: own result and buttons on the left, everybody on the right. Only the list scrolls. */
const RESULT_CSS = `
@keyframes resIn{from{transform:translateY(16px);opacity:0}}
.res{position:absolute;inset:0;display:flex;pointer-events:auto;overflow:auto;padding:14px;box-sizing:border-box;font-family:${FONT};color:#fff;background:radial-gradient(ellipse at 50% 40%,rgba(20,24,30,.45),rgba(10,12,16,.82))}
.res *{box-sizing:border-box}
.res .panel{margin:auto;width:min(980px,100%);max-height:100%;display:grid;grid-template-columns:minmax(230px,.62fr) minmax(0,1fr);background:rgba(38,45,54,.95);border-radius:16px;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,.5);animation:resIn .3s ease-out}
.res .mine{padding:20px;display:flex;flex-direction:column;gap:10px;background:rgba(68,80,96,.5);min-height:0}
.res .cap{display:flex;align-items:center;justify-content:flex-start;gap:7px;font-size:14px;letter-spacing:1.5px;text-transform:uppercase;color:rgba(255,255,255,.65)}
.res .list .cap{justify-content:space-between}
.res .place{font-size:84px;font-weight:700;line-height:.86}
.res .place sup{font-size:.4em;vertical-align:.95em;line-height:0}.res .place small{font-size:.34em;letter-spacing:1px;text-transform:uppercase}
.res .place.m1{color:#f0c04c}.res .place.m2{color:#d3dae2}.res .place.m3{color:#d99a66}
.res .mine .car{width:min(100%,250px);aspect-ratio:320/170;align-self:center;filter:drop-shadow(0 8px 8px rgba(0,0,0,.35))}
.res .car:not([src]){visibility:hidden}
.res .stats{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.res .stats small{display:block;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:rgba(255,255,255,.6)}
.res .stats b{font-size:25px;font-variant-numeric:tabular-nums}
.res .rec{display:flex;align-items:center;justify-content:center;gap:6px;padding:6px 10px;border-radius:8px;background:rgba(196,120,255,.2);color:#dcb0ff;font-weight:700;font-size:15px}
.res .btns{margin-top:auto;display:flex;flex-direction:column;gap:8px}
.res button{display:flex;align-items:center;justify-content:center;gap:8px;padding:13px 10px;border:0;border-radius:10px;background:${ACCENT};color:#fff;font:700 18px ${FONT};letter-spacing:.5px;text-transform:uppercase;cursor:pointer;touch-action:manipulation}
.res button.alt{background:rgba(255,255,255,.15)}.res button:hover{filter:brightness(1.1)}
.res p{margin:0;font-size:15px;text-align:center;color:rgba(255,255,255,.75)}
.res .list{padding:20px 20px 14px;display:flex;flex-direction:column;min-width:0;min-height:0}
.res .rows{overflow-y:auto;min-height:0;-webkit-overflow-scrolling:touch}
.res .r{display:grid;grid-template-columns:36px 64px minmax(0,1fr) 92px 84px;align-items:center;gap:8px;min-height:50px;padding:0 10px 0 6px;font-size:18px;font-variant-numeric:tabular-nums;border-top:1px solid rgba(255,255,255,.08);animation:resIn .3s ease-out backwards}
.res .r i{width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-style:normal;font-weight:700}
.res .r .m1{background:#e8b84a;color:#1d2128}.res .r .m2{background:#c7cdd4;color:#1d2128}.res .r .m3{background:#c58a55;color:#1d2128}
.res .r .car{width:64px;aspect-ratio:320/170;display:block}
.res .r b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.res .r em{font-style:normal;font-size:11px;background:rgba(255,255,255,.18);border-radius:3px;padding:1px 5px;margin-left:7px;vertical-align:2px}
.res .r span{text-align:right}.res .r .dim{color:rgba(255,255,255,.7)}.res .r .fast{color:#d3a2ff;font-weight:700}
.res .r.me{background:rgba(232,161,58,.2);box-shadow:inset 4px 0 0 ${ACCENT}}
.res .head{min-height:28px;border:0;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:rgba(255,255,255,.6)}
.res .head i{width:auto;font-weight:400}.res .head b{font-weight:400}
@media (max-height:560px) and (orientation:landscape){
  .res{padding:8px}
  .res .mine{padding:12px 14px;gap:6px}.res .list{padding:12px 14px 8px}
  .res .place{font-size:52px}.res .mine .car{width:auto;height:min(76px,21vh)}
  .res .stats b{font-size:20px}.res .stats small{font-size:11px}
  .res .rec{padding:3px 8px;font-size:13px}
  .res button{padding:9px 8px;font-size:16px}.res .btns{gap:6px}
  .res .r{min-height:36px;font-size:16px;grid-template-columns:30px 50px minmax(0,1fr) 82px 74px}
  .res .r i{width:26px;height:26px;font-size:14px}.res .r .car{width:50px}
  .res .head{min-height:22px;font-size:11px}
}
@media (max-width:700px){
  .res .panel{grid-template-columns:minmax(190px,.5fr) minmax(0,1fr)}.res .list{padding-left:10px;padding-right:8px}
  .res .r{grid-template-columns:28px minmax(0,1fr) 74px 66px;gap:6px;font-size:15px;padding-right:6px}.res .r .car,.res .r u{display:none}
}
@media (orientation:portrait){.res .panel{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}.res .mine .car{display:none}}
`;

/* ── HUD class ───────────────────────────────────────────── */

export class Hud {
  private root: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private trackSamples: [number, number][] = [];
  private mini: HTMLCanvasElement | null = null;
  private speedo: HTMLCanvasElement | null = null;
  private touch = false;
  /** Last-drawn values: skip DOM/canvas work when nothing visible changed. */
  private last: Record<string, string> = {};
  /** Results screen is up: ignore further race updates (snapshots keep arriving). */
  private over = false;
  private overlay: HTMLDivElement;
  private exitBtn: HTMLButtonElement | null = null;
  private cdEl: HTMLDivElement | null = null;
  private connEl: HTMLDivElement | null = null;
  private driftEl: HTMLDivElement | null = null;

  constructor(container: HTMLElement) {
    this.root = document.createElement("div");
    this.root.style.cssText =
      "position:fixed;inset:0;pointer-events:none;font-family:" +
      FONT +
      ";color:#fff;";
    container.appendChild(this.root);
    // persistent layer above the race HUD: countdown, exit button, dialogs.
    // buildRaceLayout() wipes root, which used to erase the countdown text.
    this.overlay = document.createElement("div");
    this.overlay.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:25;font-family:" + FONT + ";color:#fff;";
    container.appendChild(this.overlay);
    window.addEventListener("resize", () => this.applyLayout());
    onSettings(() => this.applyLayout());
  }

  setTrack(samples: [number, number][]): void {
    this.trackSamples = samples;
  }

  /* ── race HUD ──────────────────────────────────────────── */

  updateRace(s: RaceHudState) {
    if (this.over) return;
    if (!this.el.chips) {
      this.buildRaceLayout();
    }
    this.updateRaceValues(s);
    this.drawMini(s.cars);
    // speedo: redraw on visible change (km/h, revs step, nitro %), always while boosting (pulse)
    const kmh = Math.round(Math.abs(s.speedMs) * 3.6);
    const spKey = `${kmh}|${Math.round(s.nitro * 100)}|${s.boosting}|${settings.units}`;
    if (s.boosting || spKey !== this.last.speedo) {
      this.last.speedo = spKey;
      this.drawSpeedo(s.speedMs, s.nitro, s.boosting);
    }
  }

  private buildRaceLayout() {
    this.root.innerHTML = "";
    this.last = {};
    const add = (key: string, css: string, html: string) => {
      const d = document.createElement("div");
      d.style.cssText = `position:absolute;font-family:${FONT};${css}`;
      d.innerHTML = html;
      this.root.appendChild(d);
      return (this.el[key] = d);
    };
    const big = "font-size:56px;font-weight:700;line-height:58px;white-space:nowrap;";
    const tl = add("tl", "", `<div style="${PANEL}display:flex;height:118px;padding:15px 28px 0 24px">
        <div style="padding-right:27px"><div style="${LABEL}">POS</div><div id="hudPos" style="${big}"></div></div>
        <div style="width:2px;height:80px;margin-top:4px;background:rgba(255,255,255,.3)"></div>
        <div style="padding-left:26px"><div style="${LABEL}">LAP</div><div id="hudLap" style="${big}"></div></div></div>`);
    this.el.chips = tl;
    this.el.pos = tl.querySelector("#hudPos")!;
    this.el.lap = tl.querySelector("#hudLap")!;

    const tr = add("tr", "", `<div id="hudBoard" style="${PANEL}width:300px;padding:8px 0;overflow:hidden"></div>`);
    this.el.board = tr.querySelector("#hudBoard")!;

    const tc = add("tc", "left:50%;", `<div style="${PANEL}width:292px;height:118px;padding-top:15px;text-align:center"><div style="${LABEL}">TIME</div>
        <div id="hudTime" style="${big}font-variant-numeric:tabular-nums"></div></div>
      <div id="hudBest" style="margin-top:6px;height:42px;line-height:42px;text-align:center;font-size:25px;font-weight:500;color:#fff;background:linear-gradient(90deg,rgba(82,88,94,0),rgba(82,88,94,.75) 24%,rgba(82,88,94,.75) 76%,rgba(82,88,94,0))"></div>`);
    this.el.time = tc.querySelector("#hudTime")!;
    this.el.best = tc.querySelector("#hudBest")!;

    // minimap, leader line, checkpoint box
    const bl = add("bl", `width:514px;height:${MINI_H}px;`, `<canvas style="position:absolute;left:0;bottom:0"></canvas>
      <div id="hudCpWrap"><svg width="50" height="50" style="position:absolute;left:280px;bottom:62px"><path d="M4 4 46 46" stroke="rgba(255,255,255,.55)" stroke-width="3" stroke-linecap="round"/></svg>
      <div style="${PANEL}background:rgba(41,53,64,.88);position:absolute;left:330px;bottom:0;width:184px;height:84px;padding:8px 0 0 16px"><div style="${LABEL}">CHECKPOINT</div>
        <div id="hudCp" style="font-size:34px;font-weight:700;line-height:38px;font-variant-numeric:tabular-nums"></div></div></div>`);
    this.mini = bl.querySelector("canvas");
    this.el.cpWrap = bl.querySelector("#hudCpWrap")!;
    this.el.cp = bl.querySelector("#hudCp")!;

    this.speedo = add("br", "", `<canvas style="display:block"></canvas>`).querySelector("canvas");
    setupCanvas(this.mini!, MINI_W, MINI_H);
    setupCanvas(this.speedo!, DIAL_W, DIAL_H);
    this.applyLayout();
  }

  private updateRaceValues(s: RaceHudState) {
    const set = (key: string, el: HTMLElement, html: string) => {
      if (this.last[key] === html) return;
      this.last[key] = html;
      el.innerHTML = html;
    };
    set("pos", this.el.pos!, this.frac(s.pos, s.count));
    set("lap", this.el.lap!, this.frac(Math.min(s.lap + 1, s.laps), s.laps));
    const cpTotal = Math.max(1, s.cpTotal);
    set("cp", this.el.cp!, `${(s.cp + cpTotal - 1) % cpTotal} / ${cpTotal}`);
    this.el.time!.textContent = fmtTime(s.timeMs);
    set("best", this.el.best!, `<span style="color:rgba(255,255,255,.62)">BEST</span>&nbsp; <b>${s.bestLapMs ? fmtTime(s.bestLapMs) : "--:--.--"}</b>`);
    this.updateBoard(s);
  }

  private frac(cur: number, tot: number): string {
    return `${cur}<span style="${DIM};font-weight:500"> / </span><span style="${DIM}">${tot}</span>`;
  }

  /** Four places around the player, with everyone's gap to the player. */
  private updateBoard(s: RaceHudState) {
    const board = [...s.board].sort((a, b) => a.rank - b.rank);
    // gapMs is each car's gap to the car directly ahead: sum them into gaps to the leader
    let acc = 0;
    const toLeader = board.map((b, i) => (acc += i === 0 ? 0 : b.gapMs));
    const me = board.findIndex((b) => b.isMe);
    const start = Math.max(0, Math.min(me - 2, board.length - 4));
    const rows = board.slice(start, start + 4);
    const html = rows.map((b, k) => {
      const i = start + k;
      const rel = me < 0 ? 0 : toLeader[me] - toLeader[i];
      const gap = b.offline ? "OFFLINE" : b.isMe || Math.abs(rel) < 50 ? "" : `(${rel > 0 ? "+" : ""}${(rel / 1000).toFixed(1)}s)`;
      const line = k > 0 && !b.isMe && !rows[k - 1].isMe ? "border-top:2px solid rgba(255,255,255,.2);" : "border-top:2px solid transparent;";
      return `<div style="height:43px;${b.offline ? "opacity:.5;" : ""}${b.isMe ? "background:rgba(255,255,255,.17);box-shadow:inset 6px 0 0 #f3bb72;" : ""}">
        <div style="margin:0 20px;height:43px;box-sizing:border-box;${line}display:flex;align-items:center;font-size:25px;font-weight:500">
          <span style="width:34px;${b.isMe ? "" : "color:rgba(255,255,255,.62)"}">${b.rank}.</span>
          <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(b.name.toUpperCase())}</span>
          <span style="color:rgba(255,255,255,.62);margin-left:8px;font-variant-numeric:tabular-nums">${gap}</span></div></div>`;
    }).join("");
    if (this.last.board !== html) {
      this.last.board = html;
      this.el.board!.innerHTML = html;
    }
  }

  /* ── minimap: heading-up, the road around the player with fading ends ── */

  private drawMini(cars: RaceHudState["cars"]) {
    const ctx = this.mini!.getContext("2d")!;
    ctx.clearRect(0, 0, MINI_W, MINI_H);
    const pts = this.trackSamples;
    const n = pts.length;
    const me = cars.find((c) => c.isMe);
    if (n < 2 || !me) return;

    // player-relative frame: forward f = (sin h, cos h), right r = (-cos h, sin h)
    const h = me.heading ?? 0;
    const fx = Math.sin(h), fz = Math.cos(h);
    const cx = MINI_W * 0.45, cy = MINI_H * 0.64; // more road visible ahead than behind
    const map = (x: number, z: number): [number, number] => {
      const dx = x - me.x, dz = z - me.z;
      return [cx + (dz * fx - dx * fz) * MINI_SCALE, cy - (dx * fx + dz * fz) * MINI_SCALE];
    };
    let at = 0, best = Infinity;
    for (let i = 0; i < n; i++) {
      const d = (pts[i][0] - me.x) ** 2 + (pts[i][1] - me.z) ** 2;
      if (d < best) { best = d; at = i; }
    }
    // road pieces from behind to ahead, each with its distance from the player
    const road: { p: [number, number]; left: number }[] = [];
    const walk = (dir: 1 | -1, reach: number) => {
      let gone = 0;
      for (let k = dir > 0 ? 0 : 1, prev = pts[at]; gone < reach && k < n / 2; k++) {
        const q = pts[(at + dir * k + n) % n];
        gone += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
        prev = q;
        const e = { p: map(q[0], q[1]), left: reach - gone };
        if (dir > 0) road.push(e);
        else road.unshift(e);
      }
    };
    walk(-1, MINI_BEHIND_M);
    walk(1, MINI_AHEAD_M);
    ctx.lineJoin = "round";
    const stroke = (width: number, color: string) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      // the solid middle in one stroke, the fading ends piece by piece
      const solid = road.filter((r) => r.left >= MINI_FADE_M);
      ctx.beginPath();
      solid.forEach((r, i) => (i ? ctx.lineTo(...r.p) : ctx.moveTo(...r.p)));
      ctx.stroke();
      for (let i = 1; i < road.length; i++) {
        const left = Math.min(road[i].left, road[i - 1].left);
        if (left >= MINI_FADE_M) continue;
        ctx.globalAlpha = Math.max(0, left / MINI_FADE_M);
        ctx.beginPath();
        ctx.moveTo(...road[i - 1].p);
        ctx.lineTo(...road[i].p);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    };
    stroke(21, "rgba(40,34,30,.35)");
    stroke(16, "#c6c3bd");

    // start/finish line
    {
      const [sx, sy] = map(...pts[0]);
      const [tx, ty] = map(...pts[1]);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(Math.atan2(ty - sy, tx - sx));
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
        ctx.fillStyle = (i + j) % 2 ? "#1b1c20" : "#fff";
        ctx.fillRect(-4 + j * 4, -8 + i * 4, 4, 4);
      }
      ctx.restore();
    }

    for (const c of cars) {
      if (c.isMe) continue;
      const [sx, sy] = map(c.x, c.z);
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.fillStyle = c.color ?? "#e1594a";
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
    // player: white arrowhead, always pointing up
    ctx.beginPath();
    ctx.moveTo(cx, cy - 15);
    ctx.lineTo(cx + 14, cy + 15);
    ctx.lineTo(cx, cy + 8);
    ctx.lineTo(cx - 14, cy + 15);
    ctx.closePath();
    ctx.shadowColor = "rgba(0,0,0,.45)";
    ctx.shadowBlur = 5;
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.shadowBlur = 0;

    // soft edge where the road leaves the map
    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    const g = ctx.createRadialGradient(MINI_W / 2, MINI_H / 2, MINI_H * 0.4, MINI_W / 2, MINI_H / 2, MINI_W * 0.55);
    g.addColorStop(0, "#000");
    g.addColorStop(1, "transparent");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, MINI_W, MINI_H);
    ctx.restore();
  }

  /* ── speedometer + nitro gauge, measured from the reference ── */

  private drawSpeedo(speedMs: number, nitro: number, boosting: boolean) {
    const ctx = this.speedo!.getContext("2d")!;
    ctx.clearRect(0, 0, DIAL_W, DIAL_H);
    const cx = 204, cy = 150;
    const kmh = Math.max(0, Math.abs(speedMs) * 3.6);
    const { gear, rpm } = gearbox(kmh);
    const rad = Math.PI / 180;
    // 0 at the lower left, 5 on top, 8 at the right; the last third is stretched
    const ang = (r: number) => (r <= 5 ? -223 + r * 26.6 : -90 + (r - 5) * 30) * rad;
    const arc = (r: number, a: number, b: number, w: number, color: string) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, a, b);
      ctx.lineWidth = w;
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    const RED = "#ee4f3c", OFF = "rgba(190,184,176,.42)", GREY = "rgba(205,200,193,.62)";
    ctx.lineCap = "butt";
    {
      const bg = ctx.createRadialGradient(cx, cy, 30, cx, cy, 150);
      bg.addColorStop(0, "rgba(38,34,32,.42)");
      bg.addColorStop(0.7, "rgba(38,34,32,.24)");
      bg.addColorStop(1, "rgba(38,34,32,0)");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, DIAL_W, DIAL_H);
    }

    // thin outer ring and the rev band: lit up to the needle, red from 7
    const lit = Math.min(rpm, 7);
    arc(144, ang(lit), ang(7), 3, OFF);
    arc(144, ang(0), ang(lit), 3, "#fff");
    arc(144, ang(7), ang(8), 3.5, RED);
    for (let i = 0; i < 16; i++) {
      // wide gap at the numbers, hairline at the halves
      const a = ang(i / 2) + (i % 2 ? 0.35 : 0.9) * rad;
      const b = ang((i + 1) / 2) - (i % 2 ? 0.9 : 0.35) * rad;
      const red = i >= 14;
      arc(129.5, a, b, 13, red ? RED : OFF);
      if (!red && rpm > i / 2) arc(129.5, a, Math.max(a, Math.min(b, ang(rpm))), 13, "#fff");
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 23px ${FONT}`;
    for (let n = 0; n <= 8; n++) {
      ctx.fillStyle = n >= 7 ? RED : "#fff";
      ctx.fillText(String(n), cx + Math.cos(ang(n)) * 107, cy + Math.sin(ang(n)) * 107 + 1);
    }
    arc(86, ang(0), ang(8), 3, GREY);

    // needle: tapered, from the inner ring to the band
    {
      const a = ang(rpm);
      const p = (r: number, side: number) => [cx + Math.cos(a) * r - Math.sin(a) * side, cy + Math.sin(a) * r + Math.cos(a) * side] as const;
      ctx.beginPath();
      ctx.moveTo(...p(83, -4));
      ctx.lineTo(...p(137, -1));
      ctx.lineTo(...p(137, 1));
      ctx.lineTo(...p(83, 4));
      ctx.fillStyle = RED;
      ctx.fill();
    }
    // faint four-point star behind the number
    {
      const x = cx + 8, y = cy - 21, a = 37;
      ctx.beginPath();
      ctx.moveTo(x, y - a);
      for (const [px, py] of [[a, 0], [0, a], [-a, 0], [0, -a]]) ctx.quadraticCurveTo(x, y, x + px, y + py);
      ctx.fillStyle = "rgba(255,255,255,.2)";
      ctx.fill();
    }
    ctx.shadowColor = "rgba(20,16,14,.4)";
    ctx.shadowBlur = 5;
    ctx.fillStyle = "#fff";
    ctx.font = `700 68px ${FONT}`;
    ctx.fillText(String(Math.round(settings.units === "mph" ? kmh * 0.621371 : kmh)), cx, cy - 6);
    ctx.shadowBlur = 0;
    ctx.fillStyle = GREY;
    ctx.font = `500 25px ${FONT}`;
    ctx.fillText(settings.units === "mph" ? "MPH" : "KM/H", cx, cy + 37);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "right";
    ctx.fillText("GEAR", cx + 16, cy + 113);
    ctx.textAlign = "left";
    ctx.fillStyle = "#fff";
    ctx.font = `700 43px ${FONT}`;
    ctx.fillText(String(gear), cx + 24, cy + 113);

    // nitro: a slice of a ring with flat ends, filled from the bottom
    const slice = (r0: number, r1: number, top: number, bottom: number) => {
      const a = (r: number, y: number) => Math.PI - Math.asin(y / r);
      ctx.beginPath();
      ctx.arc(cx, cy, r1, a(r1, bottom), a(r1, top));
      ctx.arc(cx, cy, r0, a(r0, top), a(r0, bottom), true);
      ctx.closePath();
    };
    slice(163, 188, -87, 88);
    ctx.lineWidth = 3;
    ctx.strokeStyle = GREY;
    ctx.stroke();
    if (nitro > 0.01) {
      slice(169, 182, 82 - 163 * Math.min(1, nitro), 82);
      ctx.fillStyle = boosting ? `rgba(255,196,92,${0.8 + 0.2 * Math.sin(performance.now() / 70)})` : "#fff";
      ctx.fill();
    }
    ctx.fillStyle = GREY;
    ctx.font = `500 21px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText("NITRO", cx - 154, cy + 113);
  }

  /** Running drift score; `done` lets it fade out. */
  drift(points: number, done: boolean) {
    let el = this.driftEl;
    if (!el) {
      if (!points) return;
      el = document.createElement("div");
      el.style.cssText =
        "position:absolute;left:50%;top:32%;transform:translateX(-50%);font-size:30px;font-weight:700;letter-spacing:1px;color:#ffd27a;text-shadow:0 2px 10px rgba(0,0,0,.6);transition:opacity .6s";
      this.overlay.appendChild(el);
      this.driftEl = el;
    }
    if (points) el.textContent = `DRIFT ${points}`;
    if (done) {
      const gone = el;
      this.driftEl = null;
      gone.style.opacity = "0";
      setTimeout(() => gone.remove(), 700);
    }
  }

  /** Take everything off the screen (back to the waiting room). */
  clear() {
    this.resetRace();
    this.cdEl?.remove();
    this.cdEl = null;
    this.driftEl?.remove();
    this.driftEl = null;
    this.exitBtn?.remove();
    this.exitBtn = null;
    document.getElementById("hudExitDlg")?.remove();
  }

  /** Clear the results screen for a rematch. */
  resetRace() {
    this.over = false;
    this.root.innerHTML = "";
    this.el = {};
    this.last = {};
  }

  /* ── screen-size layout ────────────────────────────────────── */

  /** On-screen keys are up: the bottom corners belong to the player's thumbs. */
  setTouchLayout(on: boolean): void {
    this.touch = on;
    this.applyLayout();
  }

  /** Fit the reference layout to the screen. */
  private applyLayout() {
    const w = window.innerWidth, h = window.innerHeight;
    const k = Math.max(0.42, Math.min(1.4, Math.min(w / REF_W, h / REF_H)));
    const t = this.touch;
    const edge = Math.round(EDGE * k);
    const place = (key: string, origin: string, css: Partial<CSSStyleDeclaration>, scale = k) => {
      const el = this.el[key];
      if (!el) return;
      // the timer is centred with translateX(-50%): keep it when scaling
      el.style.transform = `${key === "tc" ? "translateX(-50%) " : ""}scale(${scale})`;
      el.style.transformOrigin = origin;
      Object.assign(el.style, css);
    };
    place("tl", "top left", { left: `${edge}px`, top: `${edge}px` });
    place("tr", "top right", { right: `${edge}px`, top: `${edge}px` });
    place("tc", "top center", { top: `${edge}px` });
    // with touch keys: minimap under POS/LAP, speedometer beside the pedals
    if (t) {
      place("bl", "top left", { left: `${edge}px`, top: `${edge + 126 * k}px`, bottom: "auto" }, Math.min(k, 0.5));
      place("br", "bottom right", { right: `${Math.round(14 + 218 * buttonScale())}px`, bottom: "10px" }, Math.min(k, 0.4));
    } else {
      place("bl", "bottom left", { left: `${edge}px`, top: "auto", bottom: `${edge}px` });
      place("br", "bottom right", { right: `${edge}px`, bottom: `${Math.round(38 * k)}px` });
    }
    if (this.el.cpWrap) this.el.cpWrap.style.display = t ? "none" : "";
    const b = this.exitBtn;
    if (b) {
      const s = Math.max(36, 46 * k);
      b.style.width = b.style.height = `${s}px`;
      b.style.left = t ? `${edge + 356 * k}px` : `${edge}px`;
      b.style.top = t ? `${edge}px` : `${edge + 130 * k}px`;
    }
  }

  /* ── countdown / results / flash ───────────────────────── */

  countdown(text: string) {
    let el = this.cdEl;
    if (!el) {
      el = document.createElement("div");
      el.style.cssText =
        "position:absolute;left:50%;top:38%;transform:translate(-50%,-50%);font-size:120px;font-weight:700;" +
        "text-shadow:0 6px 24px rgba(0,0,0,0.65);letter-spacing:2px;";
      this.overlay.appendChild(el);
      this.cdEl = el;
    }
    el.textContent = text;
    el.style.color = text === "GO!" ? "#ffd27a" : "#fff";
    // restart the pop animation for each number
    el.animate([{ transform: "translate(-50%,-50%) scale(1.5)", opacity: 0 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 1 }], { duration: 260, easing: "ease-out" });
    if (text === "GO!") {
      setTimeout(() => {
        el!.remove();
        if (this.cdEl === el) this.cdEl = null;
      }, 900);
    }
  }

  /** Persistent connection banner; null hides it. */
  connection(text: string | null) {
    this.connEl?.remove();
    this.connEl = null;
    if (!text) return;
    const el = document.createElement("div");
    el.style.cssText =
      "position:absolute;left:50%;top:30%;transform:translateX(-50%);background:rgba(150,45,35,0.92);padding:10px 20px;border-radius:10px;font-size:18px;font-weight:700";
    el.textContent = text;
    this.overlay.appendChild(el);
    this.connEl = el;
  }

  /** Round exit button (top-left, under POS/LAP); hidden again on the results screen. */
  showExit(onExit: () => void) {
    if (this.exitBtn) return;
    const b = document.createElement("button");
    b.title = "Leave race (Esc)";
    b.setAttribute("aria-label", "Leave race");
    b.innerHTML = icon("exit", 20);
    b.style.cssText =
      "position:absolute;border-radius:50%;border:0;pointer-events:auto;cursor:pointer;" +
      "display:flex;align-items:center;justify-content:center;color:#fff;background:rgba(58,66,76,0.78);box-shadow:0 2px 10px rgba(0,0,0,0.3);" +
      "-webkit-tap-highlight-color:transparent;touch-action:manipulation";
    b.addEventListener("click", onExit);
    this.overlay.appendChild(b);
    this.exitBtn = b;
    this.applyLayout();
  }

  get dialogOpen(): boolean {
    return !!document.getElementById("hudExitDlg");
  }

  /** Pause dialog (local races, with restart) or "Leave the race?" (online: the race goes on). */
  confirmExit(onLeave: () => void, onSettingsPage: () => void, onRestart?: () => void) {
    if (document.getElementById("hudExitDlg")) return;
    const w = document.createElement("div");
    w.id = "hudExitDlg";
    w.style.cssText =
      "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:auto;background:rgba(10,12,16,0.55)";
    w.innerHTML = `<div style="background:rgba(44,51,60,0.96);border-radius:14px;padding:22px 24px;min-width:300px;box-shadow:0 10px 40px rgba(0,0,0,.45);text-align:center">
        <div style="font-size:26px;font-weight:700;margin-bottom:6px">${onRestart ? "Paused" : "Leave the race?"}</div>
        <div style="font-size:15px;opacity:.75;margin-bottom:18px">${onRestart ? "Leaving goes back to the main menu." : "You will go back to the main menu."}</div>
        <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap">
          <button id="hudStay" style="${DLG_BTN};background:rgba(255,255,255,.14)">${icon("play", 18)} Keep racing</button>
          ${onRestart ? `<button id="hudRestart" style="${DLG_BTN};background:rgba(255,255,255,.14)">${icon("restart", 18)} Restart</button>` : ""}
          <button id="hudSettings" style="${DLG_BTN};background:rgba(255,255,255,.14)">${icon("settings", 18)} Settings</button>
          <button id="hudLeave" style="${DLG_BTN};background:#d9534f">${icon("exit", 18)} Leave</button>
        </div></div>`;
    this.overlay.appendChild(w);
    const close = () => { w.remove(); window.removeEventListener("keydown", esc, true); };
    w.querySelector("#hudSettings")!.addEventListener("click", onSettingsPage);
    w.querySelector("#hudStay")!.addEventListener("click", close);
    w.querySelector("#hudRestart")?.addEventListener("click", () => { close(); onRestart!(); });
    w.querySelector("#hudLeave")!.addEventListener("click", () => { close(); onLeave(); });
    w.addEventListener("click", (e) => { if (e.target === w) close(); });
    const esc = (e: KeyboardEvent) => {
      if (e.code !== "Escape" || document.querySelector(".mnset")) return; // the settings page on top closes first
      close();
      e.stopPropagation();
    };
    window.addEventListener("keydown", esc, true);
  }

  /** Banner shown when the local car crosses the line before the race is over. */
  finished(pos: number, count: number) {
    if (this.el.fin || this.over) return; // crossing the line last: the results are already up
    const el = document.createElement("div");
    el.style.cssText =
      `position:absolute;left:50%;top:30%;transform:translate(-50%,-50%);text-align:center;font-family:${FONT};` +
      "text-shadow:0 4px 18px rgba(0,0,0,0.6);animation:hudPop .35s ease-out";
    el.innerHTML = `<div style="font-size:64px;font-weight:700;letter-spacing:2px">FINISHED</div>
      <div style="font-size:28px;margin-top:4px">P${pos} <span style="opacity:.7">/ ${count}</span></div>
      ${count > 1 ? `<div style="font-size:16px;opacity:.75;margin-top:8px">Waiting for the other drivers...</div>` : ""}`;
    this.root.appendChild(el);
    this.el.fin = el;
  }

  /** Game-over screen: full classification + race again / main menu. */
  results(
    standings: { playerId: string; name: string; bestLapMs: number; totalTimeMs: number; bot?: boolean; finished?: boolean; offline?: boolean }[],
    opts: {
      myId: string; track: string; laps: number; newRecord: boolean;
      /** Livery per player, and a picture per livery. */
      cars: ReadonlyMap<string, number>; thumbs: () => Promise<string[]>;
      onRestart?: () => void; restartLabel?: string; waiting?: string; onMenu: () => void;
    }
  ) {
    this.over = true;
    this.exitBtn?.remove();
    this.exitBtn = null;
    document.getElementById("hudExitDlg")?.remove();
    this.root.innerHTML = "";
    this.el = {};
    const winner = standings.find((r) => r.finished !== false);
    const meIdx = standings.findIndex((r) => r.playerId === opts.myId);
    const me = standings[meIdx];
    const myPos = meIdx + 1;
    const fmt = (ms: number) => {
      const m = Math.floor(ms / 60000);
      const sec = (ms % 60000) / 1000;
      return `${m}:${sec.toFixed(3).padStart(6, "0")}`;
    };
    const suffix = (n: number) => (n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th");
    const fastest = Math.min(...standings.map((r) => r.bestLapMs || Infinity));
    const car = (id: string) => `<img class="car" data-car="${opts.cars.get(id) ?? 0}" alt="">`;
    const rows = standings.map((r, i) => {
      const dnf = r.finished === false;
      const mine = r.playerId === opts.myId;
      return `<div class="r ${mine ? "me" : ""}" style="animation-delay:${0.12 + i * 0.05}s">
        <i class="${dnf ? "" : `m${i + 1}`}">${i + 1}</i>${car(r.playerId)}
        <b>${escapeHtml(r.name)}${mine ? "<em>YOU</em>" : r.bot ? "<em>BOT</em>" : r.offline ? "<em>OFFLINE</em>" : ""}</b>
        <span>${dnf ? "DNF" : i === 0 || !winner ? fmt(r.totalTimeMs) : `+${((r.totalTimeMs - winner.totalTimeMs) / 1000).toFixed(3)}`}</span>
        <span class="${r.bestLapMs && r.bestLapMs === fastest ? "fast" : "dim"}">${r.bestLapMs ? fmt(r.bestLapMs) : "--"}</span></div>`;
    }).join("");
    const wrap = document.createElement("div");
    wrap.className = "res";
    wrap.innerHTML = `<style>${RESULT_CSS}</style>
      <div class="panel">
        <div class="mine">
          <div class="cap">${icon("flag", 14)} RACE FINISHED</div>
          <div class="place m${me && me.finished !== false ? myPos : 0}">${!me ? "Results" : me.finished === false ? "DNF" : `${myPos}<sup>${suffix(myPos)}</sup> <small>place</small>`}</div>
          ${me ? car(me.playerId) : ""}
          ${me && me.finished !== false ? `<div class="stats"><div><small>YOUR TIME</small><b>${fmt(me.totalTimeMs)}</b></div>
            <div><small>best lap</small><b>${me.bestLapMs ? fmt(me.bestLapMs) : "--"}</b></div></div>` : ""}
          ${opts.newRecord ? `<div class="rec">${icon("zap", 14)} New personal best lap</div>` : ""}
          <div class="btns">
            ${opts.onRestart ? `<button id="resAgain">${icon("restart", 18)} ${opts.restartLabel ?? "Race again"}</button>` : `<p>${opts.waiting ?? ""}</p>`}
            <button id="resMenu" class="alt">${icon("home", 18)} Main menu</button>
          </div>
        </div>
        <div class="list">
          <div class="cap"><span>${escapeHtml(opts.track)}</span><span>${opts.laps} laps</span></div>
          <div class="r head"><i>Pos</i><u></u><b>Driver</b><span>Time</span><span>Best lap</span></div>
          <div class="rows">${rows}</div>
        </div>
      </div>`;
    opts.thumbs().then((t) => {
      for (const im of wrap.querySelectorAll<HTMLImageElement>("[data-car]")) im.src = t[Number(im.dataset.car)] ?? "";
    }, () => { /* the names are enough */ });
    this.root.appendChild(wrap);
    wrap.querySelector("#resMenu")!.addEventListener("click", opts.onMenu);
    if (opts.onRestart) wrap.querySelector("#resAgain")!.addEventListener("click", opts.onRestart);
  }

  /** Like flash(), with trusted HTML (icons). Callers escape user text. */
  flashHtml(html: string) {
    const el = document.createElement("div");
    el.style.cssText =
      "position:absolute;left:50%;top:20%;transform:translateX(-50%);background:rgba(0,0,0,0.7);padding:8px 18px;border-radius:10px;font-size:15px;" +
      "display:flex;align-items:center;gap:8px;font-family:" + FONT + ";";
    el.innerHTML = html;
    this.overlay.appendChild(el);
    setTimeout(() => el.remove(), 2500);
  }

  flash(msg: string) {
    const el = document.createElement("div");
    el.style.cssText =
      "position:absolute;left:50%;top:20%;transform:translateX(-50%);background:rgba(0,0,0,0.7);padding:8px 18px;border-radius:10px;font-size:15px;font-family:" +
      FONT +
      ";";
    el.textContent = msg;
    this.root.appendChild(el);
    setTimeout(() => el.remove(), 2500);
  }
}
