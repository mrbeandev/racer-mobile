/**
 * On-screen touch keys shown during a race when "On-screen keys" is chosen.
 * They own the bottom corners; the HUD switches to its touch layout meanwhile.
 */
import { touchState } from "../input.js";
import { icon } from "./icons.js";
import { TouchPads } from "./touchPads.js";
import { buttonScale, onSettings } from "../settings.js";

type Key = keyof typeof touchState;

const IDLE = "rgba(30,36,44,0.35)";
const DOWN = "rgba(255,255,255,0.45)";

interface Def { key: Key; label: string; size: number; css: string }

// positions: thumbs in the bottom corners; the HUD moves out of the way (hud.setTouchLayout)
const DEFS: Def[] = [
  { key: "left", label: icon("chevronLeft", 46, 3), size: 92, css: "left:20px;bottom:20px" },
  { key: "right", label: icon("chevronRight", 46, 3), size: 92, css: "left:128px;bottom:20px" },
  { key: "brake", label: `${icon("brake", 24)}<span>BRAKE</span>`, size: 82, css: "right:136px;bottom:20px" },
  { key: "gas", label: `${icon("gauge", 30)}<span>GAS</span>`, size: 104, css: "right:20px;bottom:20px" },
  { key: "nitro", label: `${icon("zap", 22)}<span>NITRO</span>`, size: 70, css: "right:37px;bottom:134px" },
  { key: "drift", label: `${icon("drift", 20)}<span style="font-size:11px">DRIFT</span>`, size: 62, css: "left:236px;bottom:20px" },
  { key: "reset", label: icon("restart", 22), size: 46, css: "left:244px;bottom:96px" },
];

let container: HTMLDivElement | null = null;
let pads: TouchPads<Key> | null = null;

export function initTouchOverlay(): HTMLDivElement {
  const app = document.getElementById("app");
  if (!app) throw new Error("initTouchOverlay requires #app");
  container = document.createElement("div");
  // the layer itself ignores touches; only the buttons take them
  container.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:6;display:none";
  const els = {} as Record<Key, HTMLElement>;
  const hands = ["left", "right"].map((side) => {
    const h = document.createElement("div");
    h.style.cssText = `position:absolute;inset:0;transform-origin:bottom ${side}`;
    container!.appendChild(h);
    return h;
  });
  const size = () => { for (const h of hands) h.style.transform = `scale(${buttonScale()})`; };
  size();
  onSettings(size);
  window.addEventListener("resize", size);
  for (const d of DEFS) {
    const b = document.createElement("div");
    b.innerHTML = d.label;
    b.dataset.key = d.key;
    b.style.cssText =
      `position:absolute;${d.css};width:${d.size}px;height:${d.size}px;border-radius:50%;` +
      "display:flex;flex-direction:column;gap:2px;align-items:center;justify-content:center;pointer-events:auto;" +
      `font:700 ${d.key === "nitro" ? 12 : 14}px 'Roboto Condensed',sans-serif;color:#fff;` +
      `background:${IDLE};border:2px solid rgba(255,255,255,0.55);box-shadow:0 2px 10px rgba(0,0,0,.3);` +
      "user-select:none;-webkit-user-select:none;touch-action:none;-webkit-tap-highlight-color:transparent";
    els[d.key] = b;
    // left-hand and right-hand buttons grow out of their own corner
    (d.css.startsWith("left") ? hands[0] : hands[1]).appendChild(b);
  }
  pads = new TouchPads<Key>(els, (down) => {
    for (const d of DEFS) {
      touchState[d.key] = down.has(d.key);
      els[d.key].style.background = down.has(d.key) ? DOWN : IDLE;
    }
  });
  app.appendChild(container);
  return container;
}

export function setTouchVisible(on: boolean): void {
  if (!container) return;
  container.style.display = on ? "block" : "none";
  if (!on) pads?.release();
}
