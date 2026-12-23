// Start flow: lobby (name, car, mode, track) -> online: waiting room (code, QR,
// everybody's car, Ready) / local: controller choice + START.
import QRCode from "qrcode";
import { carThumbs } from "../render/thumbs.js";
import { scanRoomCode } from "./scan.js";
import { BOT_LEVELS, LIVERIES, MIN_HUMANS, getTrack, sampleTrack, MAX_HUMANS, PROCEDURAL_TRACKS, TRACKS, liveryIndex, type GameMode, type PlayerInfo } from "@racer/shared";
import { icon } from "./icons.js";
import { APP_VERSION, APP_COMMIT_SHORT, publicUrl } from "../appVersion.js";

export type ControllerKind = "keyboard" | "onscreen" | "phone";

export interface JoinRequest {
  name: string;
  mode: GameMode;
  roomCode?: string;
  trackId: string;
  bots: number;
  /** AI difficulty 0..2. */
  level: number;
  /** Livery index (garage). */
  car: number;
  /** Reconnect token for the room (survives a page refresh). */
  token?: string;
}

export interface MenuCallbacks {
  onJoin(req: JoinRequest): void;
  /** Car, track, look or graphics changed: refresh the backdrop. */
  onPreview(): void;
  onStart(): void;
  onReady(on: boolean): void;
  /** Car changed in the waiting room. */
  onCar(car: number): void;
  /** Host picked another map in the waiting room. */
  onTrack(trackId: string): void;
  onLeave(): void;
  onSettings(): void;
  onRequestPair(): void;
}

const FONT = "'Roboto Condensed', 'Arial Narrow', sans-serif";
const ACCENT = "#e8862e";
const PANEL = "rgba(68,80,96,0.88)";
const ALL_TRACKS = [...TRACKS, ...PROCEDURAL_TRACKS];

const ls = {
  get(k: string, d: string): string {
    try { return localStorage.getItem(k) ?? d; } catch { return d; }
  },
  set(k: string, v: string): void {
    try { localStorage.setItem(k, v); } catch { /* private mode */ }
  },
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Picture and name of a map, for the buttons that open the map picker. */
const mapLabel = (id: string, canChange: boolean) =>
  `<img src="${publicUrl(`/maps/${id}.webp`)}" alt=""><b>${esc(getTrack(id).name)}</b>${canChange ? "<span>Change</span>" : ""}`;

const CSS = `
.mn{position:absolute;inset:0;display:flex;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;
  background:linear-gradient(90deg,rgba(24,30,38,.82) 0%,rgba(24,30,38,.6) 38%,rgba(24,30,38,0) 62%);font-family:${FONT};color:#fff;z-index:20;padding:24px;box-sizing:border-box}
.mn *{box-sizing:border-box}
/* margin:auto centres when it fits and scrolls from the top when it doesn't
   (align-items:center clipped the title off-screen on short landscape tablets) */
.mn .box{width:min(540px,100%);margin:auto auto auto max(0px,4vw);display:flex;flex-direction:column;gap:14px}
.mn .col{display:flex;flex-direction:column;gap:14px;min-width:0}
.mn .cols{display:flex;flex-direction:column;gap:14px}
.mn .ic{opacity:.95}
.mn .card b{display:flex;align-items:center;gap:8px}
.mn .card b .ic{color:${ACCENT}}
.mn .go{display:flex;align-items:center;justify-content:center;gap:10px}
.mn .back{display:inline-flex;align-items:center;gap:6px}
.mn kbd .ic{vertical-align:-2px}
.mn h1{margin:0;text-align:center;font-size:44px;font-weight:700;letter-spacing:2px;text-transform:uppercase}
.mn h1 span{color:${ACCENT}}
.mn .sub{text-align:center;color:rgba(255,255,255,.6);margin-top:-8px;font-size:15px}
.mn h2{margin:0;text-align:center;font-size:30px;text-transform:uppercase;letter-spacing:1px}
.mn label{font-size:13px;text-transform:uppercase;letter-spacing:1px;color:rgba(255,255,255,.65);display:block;margin-bottom:5px}
.mn input,.mn select{width:100%;padding:11px 12px;border-radius:8px;border:1px solid rgba(255,255,255,.12);background:${PANEL};color:#fff;font:600 17px ${FONT};outline:none}
.mn input:focus,.mn select:focus{border-color:${ACCENT}}
.mn .cards{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.mn .card{background:${PANEL};border:2px solid transparent;border-radius:10px;padding:12px;cursor:pointer;text-align:left;color:#fff;font-family:${FONT};min-height:86px;transition:border-color .12s}
.mn .card:hover{border-color:rgba(255,255,255,.25)}
.mn .card.on{border-color:${ACCENT};background:rgba(70,62,52,.9)}
.mn .card b{display:block;font-size:19px;text-transform:uppercase;letter-spacing:.5px}
.mn .card small{display:block;color:rgba(255,255,255,.7);font-size:14px;margin-top:4px;line-height:1.35}
/* lobby: form on the left, the 3D car between two arrows on the right */
.mn.st{display:grid;grid-template-columns:min(600px,56vw) minmax(0,1fr);padding:0;overflow:hidden}
.mn.st .box{width:100%;max-height:100%;margin:auto 0;overflow-y:auto;padding:22px 10px 22px max(24px,env(safe-area-inset-left))}
.mn .garage{position:relative;min-height:0}
.mn .garage button{position:absolute;top:50%;width:58px;height:58px;margin-top:-29px;border-radius:50%;border:2px solid rgba(255,255,255,.55);background:rgba(30,36,44,.6);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;touch-action:manipulation}
.mn .garage button:hover{background:${ACCENT};border-color:${ACCENT}}
.mn #mnCarPrev{left:10px}.mn #mnCarNext{right:max(14px,env(safe-area-inset-right))}
.mn #mnCar{position:absolute;left:0;right:0;bottom:7%;text-align:center;text-shadow:0 2px 8px rgba(0,0,0,.7);pointer-events:none}
.mn #mnCar b{font-size:28px;text-transform:uppercase;letter-spacing:1px;display:block}
.mn #mnCar i{display:inline-block;width:10px;height:10px;border-radius:50%;margin:8px 4px 0;background:rgba(255,255,255,.4)}
.mn #mnCar i.on{background:#fff;transform:scale(1.3)}
.mn .join{display:grid;grid-template-columns:1fr auto;gap:10px}
.mn .scan{display:flex;align-items:center;gap:8px;padding:0 18px;border:0;border-radius:8px;background:rgba(255,255,255,.18);color:#fff;font:700 17px ${FONT};cursor:pointer}
.mn .gear{position:fixed;z-index:4;right:max(14px,env(safe-area-inset-right));top:12px;width:48px;height:48px;border-radius:50%;border:2px solid rgba(255,255,255,.55);background:rgba(30,36,44,.7);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;touch-action:manipulation}
.mn .gear:hover{background:${ACCENT};border-color:${ACCENT}}
.mn .wtop .trk{justify-self:end;max-width:300px}
.mn .trk:disabled{cursor:default}
/* the settings button sits in the same corner on narrow screens */
@media (max-width:1230px){.mn .wtop{padding-right:60px}}
@media (max-width:760px){.mn .wtop{grid-template-columns:auto auto minmax(0,1fr)}}
/* waiting room */
.mn.wt{background:rgba(24,30,38,.74);padding:18px max(20px,env(safe-area-inset-right)) 18px max(20px,env(safe-area-inset-left))}
.mn.wt .box{width:min(1080px,100%);margin:auto;gap:14px}
.mn .wtop{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px}
.mn .wmain{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px}
.mn .share{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:14px 18px}
.mn .share canvas{width:190px!important;height:190px!important;border-radius:8px}
.mn .rcode{font-size:38px;font-weight:700;letter-spacing:6px;margin-right:-6px;line-height:1.1;color:${ACCENT};-webkit-user-select:text;user-select:text}
.mn .slots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:1fr;gap:10px}
.mn .slot{position:relative;background:${PANEL};border:2px solid transparent;border-radius:10px;padding:6px 8px 8px;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:148px;text-align:center}
.mn .slot.me{border-color:rgba(255,255,255,.45)}
.mn .slot.ready{border-color:#63c97a}
.mn .slot.open{background:rgba(68,80,96,.3);border:2px dashed rgba(255,255,255,.2);color:rgba(255,255,255,.5);font-size:15px}
.mn .slot img,.mn .slot .ph{width:min(100%,190px);aspect-ratio:320/170;display:block}
.mn .slot b{font-size:18px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mn .slot small{font-size:13px;color:rgba(255,255,255,.7)}
.mn .slot em{font-style:normal;font-weight:700;font-size:13px;letter-spacing:.5px;margin-top:3px;color:#f0c060}
.mn .slot.ready em{color:#7fdc94}
.mn .slot button{position:absolute;top:26%;width:40px;height:40px;border-radius:50%;border:0;background:rgba(255,255,255,.22);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;touch-action:manipulation}
.mn .slot button[data-d="-1"]{left:6px}.mn .slot button[data-d="1"]{right:6px}
.mn .wbar{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:14px;align-items:center}
.mn .wbar .seg{margin:0}.mn .wbar .seg button{display:flex;align-items:center;justify-content:center;gap:6px;padding:9px 4px}
.mn .go.is{background:#3f9e58}
.mn .modal{position:fixed;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;background:rgba(10,12,16,.7)}
.mn .modal[hidden]{display:none}
.mn .modal>.panel{background:rgb(52,61,74);max-width:min(560px,94vw);max-height:96vh;overflow:auto}
.mnscan{position:fixed;inset:0;z-index:40;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:12px;padding:18px;font-family:${FONT};color:#fff}
.mnscan video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.mnscan .frame{position:absolute;left:50%;top:44%;width:min(56vh,60vw);aspect-ratio:1;transform:translate(-50%,-50%);border:3px solid #fff;border-radius:18px;box-shadow:0 0 0 200vmax rgba(0,0,0,.45)}
.mnscan .msg,.mnscan button{position:relative;font-size:17px;text-align:center;text-shadow:0 1px 6px #000}
.mnscan button{padding:11px 34px;border:0;border-radius:10px;background:${ACCENT};color:#fff;font:700 18px ${FONT};cursor:pointer}
.mn .row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.mn .seg{display:flex;gap:6px;margin-top:8px}
.mn .seg button{flex:1;padding:5px 0;border-radius:6px;border:1px solid rgba(255,255,255,.2);background:transparent;color:#fff;font:700 15px ${FONT};cursor:pointer}
.mn .seg button.on{background:${ACCENT};border-color:${ACCENT}}
.mn .go{padding:13px;border:0;border-radius:10px;background:${ACCENT};color:#fff;font:700 21px ${FONT};letter-spacing:1px;text-transform:uppercase;cursor:pointer}
.mn .go:disabled{opacity:.45;cursor:default}
.mn .back{background:transparent;border:0;color:rgba(255,255,255,.65);font:600 15px ${FONT};cursor:pointer;align-self:flex-start;padding:0}
.mn .err{color:#ff8a7a;text-align:center;min-height:18px;font-size:15px}
.mn .panel{background:${PANEL};border-radius:10px;padding:12px 14px}
.mn .keys{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:15px}
.mn .keys kbd{font:700 13px ${FONT};background:rgba(255,255,255,.12);border-radius:4px;padding:2px 6px;white-space:nowrap}
.mn .pair{display:flex;gap:16px;align-items:center}
.mn .pair canvas{background:#fff;border-radius:8px;flex:none}
.mn .code{font-size:40px;font-weight:700;letter-spacing:8px;color:${ACCENT}}
.mn .url{font-size:12px;color:rgba(255,255,255,.6);word-break:break-all}
.mn .status{font-size:16px;font-weight:700;margin:6px 0}
.mn .note{font-size:12px;color:rgba(255,255,255,.55);line-height:1.4}
.mn .trk{width:100%;height:46px;padding:0 12px 0 0;display:flex;align-items:center;gap:10px;overflow:hidden;border-radius:8px;border:1px solid rgba(255,255,255,.12);background:${PANEL};color:#fff;font:600 17px ${FONT};cursor:pointer;text-align:left}
.mn .trk img{height:100%;width:80px;object-fit:cover;flex:none}
.mn .trk b{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mn .trk span{font-size:13px;color:${ACCENT}}
.mnmaps{position:fixed;inset:0;z-index:30;display:flex;flex-direction:column;background:#171c24;color:#fff;font-family:${FONT}}
.mnmaps header{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding:12px max(20px,env(safe-area-inset-right)) 12px max(20px,env(safe-area-inset-left))}
.mnmaps h2{margin:0;font-size:26px;text-transform:uppercase;letter-spacing:1px}
.mnmaps .back{justify-self:start;display:flex;align-items:center;gap:7px;background:rgba(255,255,255,.12);border:0;border-radius:8px;color:#fff;font:700 16px ${FONT};padding:9px 15px;cursor:pointer}
.mnmaps .grid{grid-auto-rows:max-content;align-content:start;flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,44vw),1fr));gap:14px;align-content:start;padding:4px max(20px,env(safe-area-inset-right)) 24px max(20px,env(safe-area-inset-left))}
.mnmaps .map{position:relative;aspect-ratio:16/10;padding:0;border:3px solid transparent;border-radius:12px;overflow:hidden;background:#2a323d;color:#fff;font-family:${FONT};text-align:left;cursor:pointer}
.mnmaps .map:hover{border-color:rgba(255,255,255,.5)}.mnmaps .map.on{border-color:${ACCENT}}
.mnmaps .map img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.mnmaps .map svg{position:absolute;right:8px;top:8px;width:62px;padding:4px;border-radius:8px;background:rgba(20,26,34,.6)}
.mnmaps .map path{fill:none;stroke:#fff;stroke-width:3;stroke-linejoin:round}
.mnmaps .map div{position:absolute;left:0;right:0;bottom:0;padding:26px 12px 9px;background:linear-gradient(transparent,rgba(12,16,22,.88) 55%)}
.mnmaps .map b{display:block;font-size:20px;text-transform:uppercase;letter-spacing:.5px}
.mnmaps .map small{display:block;font-size:14px;color:rgba(255,255,255,.85)}
.mnmaps .map em{display:block;font-style:normal;font-size:13px;color:#ffc27a;margin-top:2px}
@media (max-height:480px){.mnmaps header{padding-top:7px;padding-bottom:7px}.mnmaps h2{font-size:20px}.mnmaps .map b{font-size:16px}.mnmaps .map small{font-size:12px}.mnmaps .map em{font-size:12px}.mnmaps .map svg{width:46px}}
.mn .inv{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border:0;border-radius:7px;background:rgba(255,255,255,.16);color:#fff;font:700 14px ${FONT};cursor:pointer;letter-spacing:0;text-transform:none}
.mn .players{display:flex;flex-wrap:wrap;gap:6px}
.mn .pl{background:rgba(255,255,255,.08);border-radius:6px;padding:4px 9px;font-size:15px}
.mn .tag{font-size:11px;font-weight:700;background:rgba(255,255,255,.18);border-radius:3px;padding:1px 4px;margin-left:5px;vertical-align:1px}
.mn .tag.host{background:${ACCENT}}
/* short landscape screens (tablets/phones in Chrome: ~360-620 px tall): two
   columns, tighter spacing, so the whole step fits without scrolling */
.nokb .mn [data-c="keyboard"]{display:none!important}
.mn .ctl-cards{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
@media (max-height:640px) and (orientation:landscape){
  .mn{padding:12px 18px;background:rgba(24,30,38,.66)}
  .mn .box{width:min(1020px,100%);gap:10px}
  .mn .cols{display:grid;grid-template-columns:1.1fr 1fr;gap:22px;align-items:start}
  .mn .col{gap:10px}
  .mn h1{font-size:30px}
  .mn .sub{margin-top:-6px;font-size:13px}
  .mn h2{font-size:24px}
  .mn label{margin-bottom:3px;font-size:12px}
  .mn input,.mn select{padding:8px 10px;font-size:15px}
  .mn .card{min-height:0;padding:9px 10px}
  .mn .card b{font-size:16px}
  .mn .card small{font-size:12.5px}
  .mn .go{padding:10px;font-size:18px}
  .mn .err{min-height:0}
  .mn .ctl-cards{grid-template-columns:1fr}
  .mn .ctl-cards .card small{display:none}
  .mn .pair canvas{width:150px!important;height:150px!important}
  .mn .code{font-size:32px}
  .mn .gear{top:7px;width:40px;height:40px}
  .mn .wtop{min-height:36px}
  .mn.st{padding:0;background:linear-gradient(90deg,rgba(24,30,38,.84) 0%,rgba(24,30,38,.7) 48%,rgba(24,30,38,0) 62%)}
  .mn.st .box{padding:10px 6px 10px max(16px,env(safe-area-inset-left));gap:8px}
  .mn .trk{height:36px;font-size:15px}.mn .trk img{width:56px}
  .mn.st .sub,.mn.st .card small{display:none}
  .mn.st h1{font-size:25px}
  .mn.st .card b{font-size:14px;justify-content:center;gap:5px;letter-spacing:0}
  .mn .garage button{width:50px;height:50px;margin-top:-25px}
  .mn #mnCar b{font-size:21px}
  .mn.wt{padding:8px max(12px,env(safe-area-inset-right)) 8px max(12px,env(safe-area-inset-left))}
  .mn.wt .box{gap:8px}
  .mn .wmain{gap:8px}
  .mn .share{padding:8px 12px;gap:3px}
  .mn .share canvas{width:min(150px,36vh)!important;height:min(150px,36vh)!important}
  .mn .rcode{font-size:28px}
  .mn .slots{gap:7px}
  .mn .slot{min-height:0;padding:3px 6px 5px}
  .mn .slot img,.mn .slot .ph{width:min(100%,17vh * 1.88)}
  .mn .slot b{font-size:15px;line-height:1.15}
  .mn .slot small{display:none}
  .mn .slot em{font-size:12px;margin-top:0}
  .mn .slot button{width:36px;height:36px;top:20%}
}
@media (orientation:portrait){
  .mn{background:rgba(24,30,38,.72)}.mn .box{margin:auto}
  .mn.st{grid-template-columns:1fr;grid-template-rows:34vh minmax(0,1fr);background:linear-gradient(rgba(24,30,38,0) 26vh,rgba(24,30,38,.82) 40vh)}
  .mn.st .box{padding:10px 18px 22px;margin:0}.mn .garage{order:-1}
  .mn .wmain,.mn .wbar{grid-template-columns:minmax(0,1fr)}
}
@media (max-width:700px) and (orientation:portrait){.mn .cards{grid-template-columns:1fr}.mn .card{min-height:0}.mn h1{font-size:34px}.mn .slots{grid-template-columns:1fr 1fr}.mn .pair{flex-direction:column;text-align:center}}
`;

export class Menu {
  private root: HTMLDivElement | null = null;
  private cb: MenuCallbacks | null = null;
  private players: PlayerInfo[] = [];
  private hostId = "";
  private myId = "";
  private roomCode = "";
  private mode: GameMode = "vsai";
  private pair: { code: string; url: string } | null = null;
  private phoneConnected = false;
  private roomUrl = "";
  /** Map of the room, and a note after the host changed it. */
  private roomTrack = "";
  private mapNote = "";
  private closeMaps: (() => void) | null = null;
  private thumbs: string[] = [];

  constructor(private container: HTMLElement) {
    if (!document.getElementById("mn-css")) {
      const st = document.createElement("style");
      st.id = "mn-css";
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    // Browsers can't tell whether a keyboard is attached: assume none on phones
    // and tablets until a driving key is pressed (Bluetooth keyboard). Keys typed
    // into a text field don't count, those come from the on-screen keyboard.
    document.documentElement.classList.toggle("nokb", !this.hasKeyboard);
    if (!this.hasKeyboard) {
      const seen = (e: KeyboardEvent) => {
        if (!/^(Arrow(Up|Down|Left|Right)|Key[WASD])$/.test(e.code) || e.target instanceof HTMLInputElement) return;
        window.removeEventListener("keydown", seen);
        this.hasKeyboard = true;
        document.documentElement.classList.remove("nokb");
        if (this.root?.querySelector("#mnDetail")) this.renderDetail();
      };
      window.addEventListener("keydown", seen);
    }
  }

  private hasKeyboard = !matchMedia("(pointer: coarse)").matches;

  setCallbacks(cb: MenuCallbacks): void {
    this.cb = cb;
  }

  get controller(): ControllerKind {
    const c = ls.get("racer-controller", "keyboard");
    return c === "onscreen" || c === "phone" ? c : this.hasKeyboard ? "keyboard" : "onscreen";
  }

  /** Saved garage choice. */
  get car(): number {
    return liveryIndex(Number(ls.get("racer-car", "0")));
  }

  get track(): string {
    const t = ls.get("racer-track", TRACKS[0].id);
    return ALL_TRACKS.some((x) => x.id === t) ? t : TRACKS[0].id;
  }

  /** Where the 3D car goes on screen (between the arrows); null = middle. */
  get garage(): DOMRect | null {
    return this.root?.querySelector(".garage")?.getBoundingClientRect() ?? null;
  }

  private turnCar(d: number): void {
    ls.set("racer-car", String((this.car + d + LIVERIES.length) % LIVERIES.length));
  }

  /** On the start screen with nothing half-entered: the page may reload for an update. */
  get resting(): boolean {
    const code = this.root?.querySelector<HTMLInputElement>("#mnCode");
    return !!code && !code.value && document.activeElement?.tagName !== "INPUT" && !document.querySelector(".mnset,.mnmaps,.mnscan");
  }

  hide(): void {
    this.closeMaps?.(); // the race started behind the map picker
    this.root?.remove();
    this.root = null;
  }

  private mount(html: string, cls = "", side = ""): HTMLDivElement {
    this.hide();
    const r = document.createElement("div");
    r.className = `mn ${cls}`;
    r.innerHTML = `<div class="box">${html}</div>${side}<button class="gear" id="mnSettings" type="button" aria-label="Settings" title="Settings">${icon("settings", 24)}</button>`;
    r.querySelector("#mnSettings")!.addEventListener("click", () => this.cb?.onSettings());
    this.container.appendChild(r);
    this.root = r;
    return r;
  }

  /* ── step 1 ────────────────────────────────────────────── */

  /** `room`: opened from an invite link, only the name is missing. */
  showStart(error = "", room = ""): void {
    const m = room ? "multi" : ls.get("racer-mode", "vsai");
    this.mode = m === "multi" || m === "solo" ? m : "vsai";
    const bots = ls.get("racer-bots", "5");
    const r = this.mount(`
      <h1>Poly <span>Racing</span></h1>
      <div class="sub">Low-poly circuit racing · v${esc(APP_VERSION)} · ${esc(APP_COMMIT_SHORT)}</div>
      <div class="row">
        <div><label>Driver name</label><input id="mnName" maxlength="16" placeholder="Your name" value="${esc(ls.get("racer-name", ""))}"></div>
        <div><label>Map</label><button class="trk" id="mnTrack" type="button"></button></div>
      </div>
      <div class="cards" id="mnModes">
        <div class="card" role="button" tabindex="0" data-mode="multi"><b>${icon("users")}Multiplayer</b><small>Race up to ${MAX_HUMANS - 1} friends.</small></div>
        <div class="card" role="button" tabindex="0" data-mode="vsai"><b>${icon("bot")}Vs AI</b><small>Race against bots.</small></div>
        <div class="card" role="button" tabindex="0" data-mode="solo"><b>${icon("user")}Solo</b><small>Free practice on your own.</small></div>
      </div>
      <div class="row" id="mnLevelRow">
        <div><label>Bots</label><div class="seg" id="mnBots" style="margin-top:0">${["3", "5", "7"].map((n) => `<button data-b="${n}" class="${n === bots ? "on" : ""}">${n}</button>`).join("")}</div></div>
        <div><label>AI difficulty</label><div class="seg" id="mnLevel" style="margin-top:0">${BOT_LEVELS.map((n, i) => `<button data-l="${i}">${n}</button>`).join("")}</div></div>
      </div>
      <div id="mnCodeRow"><label>Joining a friend? Enter their room code or scan it</label><div class="join">
        <input id="mnCode" maxlength="5" placeholder="Room code" autocomplete="off" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:2px" value="${esc(room)}">
        <button class="scan" id="mnScan" type="button">${icon("scan", 20)} Scan QR</button></div></div>
      <div class="err" id="mnErr">${esc(error)}</div>
      <button class="go" id="mnNext"></button>`, "st", `<div class="garage">
        <button id="mnCarPrev" aria-label="Previous car">${icon("chevronLeft", 30, 3)}</button>
        <button id="mnCarNext" aria-label="Next car">${icon("chevronRight", 30, 3)}</button>
        <div id="mnCar"></div></div>`);
    const $ = <T extends HTMLElement>(id: string) => r.querySelector<T>("#" + id)!;
    const name = $<HTMLInputElement>("mnName");
    const paintTrack = () => {
      const t = getTrack(this.track);
      $("mnTrack").innerHTML = mapLabel(t.id, true);
    };
    paintTrack();
    $("mnTrack").addEventListener("click", () => this.pickMap(this.track, () => { paintTrack(); this.cb?.onPreview(); }));
    const paintCar = () => {
      $("mnCar").innerHTML = `<b>${esc(LIVERIES[this.car].name)}</b>${LIVERIES.map((_, i) => `<i class="${i === this.car ? "on" : ""}"></i>`).join("")}`;
    };
    for (const [id, d] of [["mnCarPrev", -1], ["mnCarNext", 1]] as const)
      $(id).addEventListener("click", () => { this.turnCar(d); paintCar(); });
    paintCar();
    name.addEventListener("input", () => ls.set("racer-name", name.value.trim()));
    const next = $<HTMLButtonElement>("mnNext");
    const codeIn = $<HTMLInputElement>("mnCode");
    const paint = () => {
      const code = codeIn.value.trim().toUpperCase();
      next.innerHTML = this.mode !== "multi" ? `Next ${icon("arrowRight", 20)}` : code ? `Join room ${esc(code)}` : `${icon("users", 20)} Create room`;
      r.querySelectorAll<HTMLElement>("#mnModes .card").forEach((c) => c.classList.toggle("on", c.dataset.mode === this.mode));
      $("mnCodeRow").style.display = this.mode === "multi" ? "" : "none";
      $("mnLevelRow").style.display = this.mode === "vsai" ? "" : "none";
      r.querySelectorAll<HTMLElement>("#mnLevel button").forEach((b) => b.classList.toggle("on", b.dataset.l === ls.get("racer-level", "1")));
    };
    r.querySelectorAll<HTMLElement>("#mnModes .card").forEach((c) =>
      c.addEventListener("click", () => {
        this.mode = c.dataset.mode as GameMode;
        ls.set("racer-mode", this.mode);
        paint();
      })
    );
    r.querySelectorAll<HTMLElement>("#mnBots button").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        ls.set("racer-bots", b.dataset.b!);
        r.querySelectorAll("#mnBots button").forEach((x) => x.classList.toggle("on", x === b));
        this.mode = "vsai";
        ls.set("racer-mode", "vsai");
        paint();
      })
    );
    r.querySelectorAll<HTMLElement>("#mnLevel button").forEach((b) =>
      b.addEventListener("click", () => { ls.set("racer-level", b.dataset.l!); paint(); })
    );
    codeIn.addEventListener("input", paint);
    codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    $("mnScan").addEventListener("click", () => {
      void scanRoomCode(this.container).then((code) => {
        if (!code || this.root !== r) return;
        codeIn.value = code;
        paint();
        submit();
      });
    });
    paint();
    const submit = () => {
      const nm = name.value.trim();
      if (!nm) {
        $("mnErr").textContent = "Enter a name";
        name.focus();
        return;
      }
      ls.set("racer-name", nm);
      next.disabled = true;
      next.textContent = "Connecting...";
      this.cb?.onJoin({
        name: nm,
        mode: this.mode,
        roomCode: this.mode === "multi" ? codeIn.value.trim().toUpperCase() || undefined : undefined,
        trackId: this.track,
        bots: Number(ls.get("racer-bots", "5")),
        level: Number(ls.get("racer-level", "1")),
        car: this.car,
      });
    };
    next.addEventListener("click", submit);
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    if (!name.value) name.focus();
  }

  /** Full-screen map choice with an aerial picture of each. */
  private pickMap(current: string, done: (id: string) => void): void {
    const el = document.createElement("div");
    el.className = "mnmaps";
    el.innerHTML = `<header><button class="back" type="button">${icon("arrowLeft")} Back</button><h2>Choose a map</h2><span></span></header><div class="grid">${ALL_TRACKS.map(({ id }) => {
      const t = getTrack(id), pts = sampleTrack(t, 6);
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
      const x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, h = Math.max(...zs) - z0, k = Math.min(50 / w, 38 / h);
      const d = pts.map(([x, z], i) => `${i ? "L" : "M"}${(29 + (x - x0 - w / 2) * k).toFixed(1)} ${(22 + (z - z0 - h / 2) * k).toFixed(1)}`).join("");
      const km = pts.reduce((a, p, i) => a + Math.hypot(p[0] - pts[(i + 1) % pts.length][0], p[1] - pts[(i + 1) % pts.length][1]), 0) / 1000;
      const jumps = t.ramps?.length ?? 0, best = Number(ls.get(`racer-best2-${id}`, "0"));
      return `<button type="button" class="map ${id === current ? "on" : ""}" data-id="${id}">
        <img src="${publicUrl(`/maps/${id}.webp`)}" alt="" loading="lazy">
        <svg viewBox="0 0 58 44"><path d="${d}Z"/></svg>
        <div><b>${esc(t.name)}</b><small>${esc(t.about ?? "")}</small>
        <em>${km.toFixed(1)} km · ${jumps} jump${jumps === 1 ? "" : "s"}${best ? ` · best ${(best / 1000).toFixed(2)} s` : ""}</em></div></button>`;
    }).join("")}</div>`;
    this.container.appendChild(el);
    const close = () => { el.remove(); window.removeEventListener("keydown", esc_, true); this.closeMaps = null; };
    this.closeMaps = close;
    const esc_ = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("keydown", esc_, true);
    el.querySelector(".back")!.addEventListener("click", close);
    el.querySelector(".grid")!.addEventListener("click", (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id;
      if (!id) return;
      ls.set("racer-track", id);
      close();
      done(id);
    });
    el.querySelector(".map.on")?.scrollIntoView({ block: "nearest" });
  }

  /** Join immediately (refreshed page or shared room link). */
  joinWith(req: JoinRequest): void {
    const next = this.root?.querySelector<HTMLButtonElement>("#mnNext");
    if (next) {
      next.disabled = true;
      next.textContent = "Starting...";
    }
    this.cb?.onJoin(req);
  }

  showError(msg: string): void {
    if (this.root?.querySelector("#mnNext")) this.showStart(msg);
    else {
      const e = this.root?.querySelector("#mnErr");
      if (e) e.textContent = msg;
    }
  }

  /* ── online: waiting room ──────────────────────────────── */

  showWaiting(info: { myId: string; roomCode: string; url: string; trackId: string; players: PlayerInfo[]; hostId: string }): void {
    this.myId = info.myId;
    this.roomCode = info.roomCode;
    this.roomUrl = info.url;
    this.mode = "multi";
    this.players = info.players;
    this.hostId = info.hostId;
    this.roomTrack = info.trackId;
    this.mapNote = "";
    const r = this.mount(`
      <div class="wtop"><button class="back" id="mnBack">${icon("arrowLeft")} Leave</button><h2>Waiting room</h2><button class="trk" id="mnRoomMap" type="button"></button></div>
      <div class="wmain">
        <div class="panel share">
          <canvas id="mnRoomQr"></canvas>
          <div class="note">Scan to join, or enter the code</div>
          <div class="rcode">${esc(info.roomCode)}</div>
          <button id="mnInvite" class="inv">${icon("users", 15)} Share link</button>
        </div>
        <div class="slots" id="mnPlayers"></div>
      </div>
      <div class="wbar">
        <div class="seg" id="mnCtl">
          <button data-c="keyboard">${icon("keyboard")}Keyboard</button>
          <button data-c="onscreen">${icon("touch")}On-screen</button>
          <button data-c="phone">${icon("smartphone")}<span id="mnPhoneLbl">Phone</span></button>
        </div>
        <button class="go" id="mnReady"></button>
      </div>
      <div class="err" id="mnErr" style="color:rgba(255,255,255,.8)"></div>
      <div class="modal" id="mnPairBox" hidden><div class="panel"><button class="back" id="mnPairClose">${icon("close")} Close</button><div id="mnDetail"></div></div></div>`, "wt");
    void QRCode.toCanvas(r.querySelector("#mnRoomQr") as HTMLCanvasElement, info.url, { width: 380, margin: 2 });
    r.querySelector("#mnBack")!.addEventListener("click", () => this.cb?.onLeave());
    r.querySelector("#mnRoomMap")!.addEventListener("click", () => this.pickMap(this.roomTrack, (id) => this.cb?.onTrack(id)));
    r.querySelector("#mnInvite")!.addEventListener("click", (e) => void this.share(e.currentTarget as HTMLElement));
    const box = r.querySelector<HTMLElement>("#mnPairBox")!;
    r.querySelector("#mnPairClose")!.addEventListener("click", () => { box.hidden = true; });
    r.querySelectorAll<HTMLElement>("#mnCtl [data-c]").forEach((c) =>
      c.addEventListener("click", () => {
        ls.set("racer-controller", c.dataset.c!);
        this.renderDetail();
        box.hidden = c.dataset.c !== "phone";
      })
    );
    r.querySelector("#mnReady")!.addEventListener("click", () => this.cb?.onReady(!this.me?.ready));
    r.querySelector("#mnPlayers")!.addEventListener("click", (e) => {
      const d = Number((e.target as HTMLElement).closest<HTMLElement>("[data-d]")?.dataset.d);
      if (!d) return;
      this.turnCar(d);
      this.cb?.onCar(this.car);
      this.renderSlots();
    });
    this.renderDetail();
    this.setPhoneConnected(this.phoneConnected);
    box.hidden = this.controller !== "phone" || this.phoneConnected;
    this.renderSlots();
    if (!this.thumbs.length) carThumbs().then((t) => { this.thumbs = t; this.renderSlots(); }, () => { /* names only */ });
  }

  private get me(): PlayerInfo | undefined {
    return this.players.find((p) => p.id === this.myId);
  }

  private async share(b: HTMLElement): Promise<void> {
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ title: "Poly Racing", text: `Race me! Room ${this.roomCode}`, url: this.roomUrl });
      else {
        await navigator.clipboard.writeText(this.roomUrl);
        b.textContent = "Link copied";
      }
    } catch (e) {
      if ((e as DOMException).name !== "AbortError") b.textContent = this.roomUrl;
    }
  }

  private renderSlots(): void {
    const r = this.root;
    const box = r?.querySelector<HTMLElement>("#mnPlayers");
    if (!r || !box) return;
    const cards = this.players.map((p) => {
      const mine = p.id === this.myId;
      const car = mine ? this.car : p.car; // mine at once, without waiting for the server
      const state = p.away ? "RECONNECTING" : p.ready ? "READY" : "NOT READY";
      return `<div class="slot ${mine ? "me" : ""} ${p.ready ? "ready" : ""}">
        ${this.thumbs[car] ? `<img src="${this.thumbs[car]}" alt="">` : `<div class="ph"></div>`}
        ${mine ? `<button data-d="-1" aria-label="Previous car">${icon("chevronLeft", 22, 3)}</button><button data-d="1" aria-label="Next car">${icon("chevronRight", 22, 3)}</button>` : ""}
        <b>${esc(p.name)}${mine ? " (you)" : ""}${p.id === this.hostId ? `<span class="tag host">HOST</span>` : ""}</b>
        <small>${esc(LIVERIES[car].name)}</small><em>${state}</em></div>`;
    });
    while (cards.length < MAX_HUMANS) cards.push(`<div class="slot open">Open seat</div>`);
    box.innerHTML = cards.join("");
    const map = r.querySelector<HTMLButtonElement>("#mnRoomMap")!;
    const host = this.hostId === this.myId;
    map.innerHTML = mapLabel(this.roomTrack, host);
    map.disabled = !host;
    map.title = host ? "Change the map" : "The host chooses the map";
    const ready = this.players.filter((p) => p.ready).length;
    const b = r.querySelector<HTMLButtonElement>("#mnReady")!;
    b.classList.toggle("is", !!this.me?.ready);
    b.innerHTML = this.me?.ready ? `${icon("check", 20)} Ready (tap to cancel)` : `${icon("flag", 20)} I'm ready`;
    r.querySelector("#mnErr")!.textContent =
      this.players.length < MIN_HUMANS ? `${this.mapNote}Waiting for friends to join` : this.mapNote && !this.me?.ready ? `${this.mapNote}Press ready to race on it.` : `${ready} of ${this.players.length} ready. The race starts when everyone is ready.`;
  }

  /* ── local races: controller choice ────────────────────── */

  showController(info: { myId: string; roomCode: string; mode?: GameMode; players: PlayerInfo[]; hostId: string }): void {
    this.myId = info.myId;
    this.roomCode = info.roomCode;
    this.mode = info.mode ?? this.mode;
    this.players = info.players;
    this.hostId = info.hostId;
    const r = this.mount(`
      <div class="cols"><div class="col">
      <button class="back" id="mnBack">${icon("arrowLeft")} Back</button>
      <h2>How will you drive?</h2>
      <div class="cards ctl-cards" id="mnCtl">
        <div class="card" role="button" tabindex="0" data-c="keyboard"><b>${icon("keyboard")}Keyboard</b><small>Arrow keys or WASD on this computer.</small></div>
        <div class="card" role="button" tabindex="0" data-c="onscreen"><b>${icon("touch")}On-screen keys</b><small>Touch buttons over the game, for phones and tablets.</small></div>
        <div class="card" role="button" tabindex="0" data-c="phone"><b>${icon("smartphone")}Phone controller</b><small>Scan a QR code. Tilt or buttons on your phone.</small></div>
      </div>
      </div><div class="col">
      <div class="panel" id="mnDetail"></div>
      <div class="panel">
        <label id="mnRoomLbl"></label>
        <div class="players" id="mnPlayers"></div>
      </div>
      <div class="err" id="mnErr"></div>
      <button class="go" id="mnStart">${icon("flag", 20)} Start race</button>
      </div></div>`);
    r.querySelector("#mnBack")!.addEventListener("click", () => this.cb?.onLeave());
    r.querySelectorAll<HTMLElement>("#mnCtl .card").forEach((c) =>
      c.addEventListener("click", () => {
        ls.set("racer-controller", c.dataset.c!);
        this.renderDetail();
      })
    );
    r.querySelector("#mnStart")!.addEventListener("click", () => this.cb?.onStart());
    this.renderDetail();
    this.renderPlayers();
  }

  private renderDetail(): void {
    const r = this.root;
    if (!r) return;
    const c = this.controller;
    r.querySelectorAll<HTMLElement>("#mnCtl [data-c]").forEach((x) => x.classList.toggle("on", x.dataset.c === c));
    const d = r.querySelector<HTMLElement>("#mnDetail")!;
    if (c === "keyboard") {
      d.innerHTML = `<div class="keys">
        <span><kbd>W</kbd> <kbd>${icon("arrowUp")}</kbd></span><span>Throttle</span>
        <span><kbd>S</kbd> <kbd>${icon("arrowDown")}</kbd></span><span>Brake, then reverse when stopped</span>
        <span><kbd>A</kbd> <kbd>D</kbd> <kbd>${icon("arrowLeft")}</kbd> <kbd>${icon("arrowRight")}</kbd></span><span>Steer (hold longer to turn harder)</span>
        <span><kbd>Space</kbd></span><span>Handbrake</span>
        <span><kbd>Shift</kbd> <kbd>N</kbd></span><span>Nitro</span>
        <span><kbd>R</kbd></span><span>Reset to the track</span>
        <span><kbd>Esc</kbd></span><span>Pause</span>
        <span><kbd>M</kbd></span><span>All sound on/off</span>
        <span><kbd>B</kbd></span><span>Music on/off</span></div>`;
    } else if (c === "onscreen") {
      d.innerHTML = `<div class="note" style="font-size:15px;color:rgba(255,255,255,.8)">Touch buttons appear during the race: steer left/right bottom-left, GAS, BRAKE and NITRO bottom-right. Multi-touch works, so you can steer and accelerate together.</div>`;
    } else {
      if (!this.pair) {
        d.innerHTML = `<div class="status">Getting a pairing code...</div>`;
        this.cb?.onRequestPair();
      } else this.renderPair();
    }
  }

  setPair(code: string, url: string): void {
    this.pair = { code, url };
    if (this.controller === "phone") this.renderPair();
  }

  setPhoneConnected(on: boolean): void {
    this.phoneConnected = on;
    const lbl = this.root?.querySelector("#mnPhoneLbl");
    if (lbl) lbl.textContent = on ? "Phone connected" : "Phone";
    const box = this.root?.querySelector<HTMLElement>("#mnPairBox");
    if (box && on) box.hidden = true;
    if (this.controller === "phone" && this.pair) this.renderPair();
  }

  private renderPair(): void {
    const d = this.root?.querySelector<HTMLElement>("#mnDetail");
    if (!d || !this.pair) return;
    d.innerHTML = `<div class="pair">
        <canvas id="mnQr" width="200" height="200"></canvas>
        <div>
          <div class="note">Scan with your phone camera, or open the link and enter the code</div>
          <div class="code">${esc(this.pair.code)}</div>
          <div class="url">${esc(this.pair.url)}</div>
          <div class="status" style="color:${this.phoneConnected ? "#7fd07f" : "#f0c060"}">${this.phoneConnected ? "Phone connected" : "Waiting for phone..."}</div>
          <div class="note">Steer with the arrows, or switch on Tilt at the top of the phone screen.</div>
        </div></div>`;
    void QRCode.toCanvas(d.querySelector("#mnQr") as HTMLCanvasElement, this.pair.url, { width: 200, margin: 2 });
  }

  setPlayers(players: PlayerInfo[], hostId: string, trackId: string): void {
    if (trackId !== this.roomTrack) this.mapNote = `Map changed to ${getTrack(trackId).name}. `;
    this.roomTrack = trackId;
    this.players = players;
    this.hostId = hostId;
    this.renderSlots();
    this.renderPlayers();
  }

  private renderPlayers(): void {
    const r = this.root;
    if (!r?.querySelector("#mnRoomLbl")) return;
    r.querySelector("#mnRoomLbl")!.textContent = `${this.mode === "vsai" ? "Vs AI" : "Solo"} · ${this.players.length} driver${this.players.length === 1 ? "" : "s"}`;
    r.querySelector("#mnPlayers")!.innerHTML = this.players
      .map(
        (p) =>
          `<span class="pl">${esc(p.name)}${p.id === this.myId ? " (you)" : ""}${p.bot ? `<span class="tag">${icon("bot", 11, 2.6)} BOT</span>` : ""}${p.id === this.hostId ? `<span class="tag host">${icon("crown", 11, 2.6)} HOST</span>` : ""}</span>`
      )
      .join("");
  }

  /** Lock the controls once the countdown begins. */
  starting(): void {
    const s = this.root?.querySelector<HTMLButtonElement>("#mnStart");
    if (s) {
      s.disabled = true;
      s.textContent = "Starting...";
    }
  }
}
