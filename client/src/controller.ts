// Phone controller page. It only reports which buttons are down (and the tilt
// angle); the game page merges that like a keyboard. The full state is sent on
// every change and repeated, so a lost message can't leave anything stuck.
import "@fontsource/roboto-condensed/400.css";
import "@fontsource/roboto-condensed/700.css";
import type { CtlInputMsg, ServerMsg } from "@racer/shared";
import { GameSocket } from "./net/socket.js";
import { DirectLink } from "./net/rtc.js";
import { tiltAngle, tiltSteer } from "./tilt.js";
import { TouchPads } from "./ui/touchPads.js";
import { goFullscreenLandscape, installRotateGuard } from "./ui/rotate.js";
import { icon, type IconName } from "./ui/icons.js";

for (const el of document.querySelectorAll<HTMLElement>("[data-icon]"))
  el.outerHTML = icon(el.dataset.icon as IconName, Number(el.dataset.size) || "1.2em");

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let code = (new URLSearchParams(location.search).get("code") ?? "").toUpperCase();
let paired = false;
let note = "";
$<HTMLInputElement>("codeInput").value = code;

/* ── connection ──────────────────────────────────────────── */

const net = new GameSocket();
const link = new DirectLink(
  (data) => net.send({ t: "rtc", data }),
  (data) => { const ms = Number(data); if (ms > 0) navigator.vibrate?.(Math.min(200, ms)); },
  () => paint()
);

net.on((m: ServerMsg) => {
  if (m.t === "ctl_ok") {
    if (!paired) navigator.vibrate?.(60);
    paired = true;
    note = "";
    link.offer();
  } else if (m.t === "rtc") link.receive(m.data);
  else if (m.t === "error") {
    paired = false;
    code = "";
    note = m.message;
    link.close();
  }
  paint();
});
net.stayConnected(join, () => { paired = false; note = "Connection lost. Reconnecting..."; paint(); });

function join() {
  note = "";
  if (code.length === 4) net.send({ t: "ctl_join", code });
  paint();
}
$("pairBtn").addEventListener("click", () => {
  code = $<HTMLInputElement>("codeInput").value.trim().toUpperCase();
  if (code.length !== 4) { note = "The code has 4 characters"; paint(); return; }
  void goFullscreenLandscape();
  join();
});

function paint() {
  const showPads = code.length === 4 && (paired || !!note);
  $("pair").style.display = showPads ? "none" : "";
  $("pads").classList.toggle("on", showPads);
  $("tilt").hidden = $("reset").hidden = !showPads;
  $("dot").className = paired ? "ok" : note ? "bad" : "";
  $("status").textContent = note || (paired ? (link.open ? "Connected (direct)" : "Connected") : code ? "Connecting..." : "Not connected");
}

// a phone that slept keeps a dead socket for minutes: start a new one
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else {
    if (Date.now() - hiddenAt > 1500) net.restart();
    void keepAwake();
  }
});

async function keepAwake() {
  try { await navigator.wakeLock?.request("screen"); } catch { /* not allowed */ }
}

/* ── buttons ─────────────────────────────────────────────── */

type Pad = "left" | "right" | "gas" | "brake" | "nitro" | "drift" | "reset";
let down: ReadonlySet<Pad> = new Set();
new TouchPads<Pad>(
  { left: $("left"), right: $("right"), gas: $("gas"), brake: $("brake"), nitro: $("nitro"), drift: $("drift"), reset: $("reset") },
  (now) => {
    if (now.size > down.size) navigator.vibrate?.(10);
    down = now;
    send(true);
  },
  $("pads")
);
$("pads").addEventListener("touchend", () => void keepAwake());
$("full").addEventListener("click", () => void goFullscreenLandscape());

/* ── tilt ────────────────────────────────────────────────── */

let tilt = false;
let angle = 0;
let centre = 0;
let lastReading = 0;

function onTilt(e: DeviceOrientationEvent) {
  if (e.beta === null || e.gamma === null) return; // no sensor: some browsers send empty events
  const screenAngle = screen.orientation?.angle ?? Number((window as unknown as { orientation?: number }).orientation ?? 0);
  const a = tiltAngle(e.beta, e.gamma, screenAngle);
  if (!lastReading) centre = angle = a; // however it is held now is straight ahead
  angle += (a - angle) * 0.5;
  lastReading = Date.now();
}

function setTilt(on: boolean, why = "") {
  tilt = on;
  lastReading = 0;
  angle = centre = 0;
  $("tilt").classList.toggle("on", on);
  $("meter").classList.toggle("on", on);
  window.removeEventListener("deviceorientation", onTilt);
  if (on) window.addEventListener("deviceorientation", onTilt);
  store.set("ctl-tilt", on ? "1" : "0");
  note = why;
  if (why) setTimeout(() => { if (note === why) { note = ""; paint(); } }, 4000);
  paint();
}

$("tilt").addEventListener("click", async () => {
  if (tilt) return setTilt(false);
  const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
  try {
    if (D?.requestPermission && (await D.requestPermission()) !== "granted") return setTilt(false, "Motion access was denied. Use the arrows.");
  } catch { return setTilt(false, "Motion access was denied. Use the arrows."); }
  setTilt(true);
  setTimeout(() => { if (tilt && !lastReading) setTilt(false, "This phone has no tilt sensor. Use the arrows."); }, 1500);
});

/* ── sending ─────────────────────────────────────────────── */

let n = 0;
let relayAt = 0;
function send(changed: boolean) {
  if (!paired) return;
  const arrows = (down.has("right") ? 1 : 0) - (down.has("left") ? 1 : 0);
  // the arrows always work, also with tilt on
  const useTilt = tilt && lastReading > 0 && !down.has("left") && !down.has("right");
  n = Math.max(n + 1, Date.now());
  const m: CtlInputMsg = {
    t: "ctl_input", n, analog: useTilt, steer: useTilt ? tiltSteer(angle - centre) : arrows,
    throttle: down.has("gas") ? 1 : 0, brake: down.has("brake") ? 1 : 0,
    handbrake: down.has("drift"), nitro: down.has("nitro"), reset: down.has("reset"),
  };
  link.send(JSON.stringify(m));
  // with a direct link the relay is only the safety net
  if (changed || !link.open || n - relayAt > 200) {
    relayAt = n;
    net.send(m);
  }
}
setInterval(() => {
  send(false);
  if (tilt) $("meter").querySelector("i")!.style.left = `${50 + tiltSteer(angle - centre) * 45}%`;
}, 33);

document.addEventListener("contextmenu", (e) => e.preventDefault());
installRotateGuard({ title: "Rotate your phone", text: "Hold your phone sideways to drive." });
if (store.get("ctl-tilt") === "1" && !("requestPermission" in (window.DeviceOrientationEvent ?? {}))) $("tilt").click();
paint();
