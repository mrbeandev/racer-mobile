import { LIVERIES, resolveCarPair, sampleTrack, getTrack, type PlayerInfo, type ResultsMsg, type ServerMsg, type SnapshotMsg } from "@racer/shared";
import { GameSocket } from "./net/socket.js";
import { PhoneLink } from "./net/phoneLink.js";
import { PeerMesh } from "./net/peers.js";
import { LocalGame } from "./game/localGame.js";
import { NetState, type RenderCar } from "./game/netstate.js";
import { LocalPredictor, predictionTrack } from "./game/predictor.js";
import { SceneView } from "./render/scene.js";
import { KeyboardInput, touchInput } from "./input.js";
import { Hud, fmtTime } from "./ui/hud.js";
import { telemetry } from "./telemetry.js";
import { SoundEngine } from "./audio/sound.js";
import { resolveQuality } from "./render/quality.js";
import { applyLook, lookFor } from "./render/look.js";
import { Menu } from "./ui/menu.js";
import { openSettings } from "./ui/settingsScreen.js";
import { settings } from "./settings.js";
import type { Tuner } from "./ui/tuner.js";
import { initTouchOverlay, setTouchVisible } from "./ui/touchControls.js";
import { goFullscreenLandscape, installRotateGuard, isTouchDevice } from "./ui/rotate.js";
import { PerfMonitor, runPerfTest } from "./perf.js";
import { icon } from "./ui/icons.js";
import { APP_COMMIT, APP_COMMIT_SHORT } from "./appVersion.js";
import { carThumbs } from "./render/thumbs.js";
import { isInstalledApp, takeInvite } from "./platform.js";
import { checkForUpdate, startUpdates } from "./update.js";

/* ── DOM refs ───────────────────────────────────────────── */

const app = document.getElementById("app")!;
const hud = new Hud(app);
(window as unknown as { __hud?: Hud }).__hud = hud; // inspection tooling (tools/hudshot.mjs)

/* ── Systems ─────────────────────────────────────────────── */

const net = new GameSocket();
const netstate = new NetState();
let predictor: LocalPredictor | null = null;
/** Solo / vs-AI race running in this page; null when racing online. */
let game: LocalGame | null = null;
const phone = new PhoneLink();
/** Direct links to the other players of an online room. */
const mesh = new PeerMesh((to, data) => net.send({ t: "peer", to, data }), (id, car, rtt) => netstate.pushDirect(id, car, rtt),
  (id, dvx, dvz) => { if (racing && !localFinished) predictor?.shove(id, dvx, dvz); });
const keyboard = new KeyboardInput();
const sound = new SoundEngine();
(window as unknown as { __sound?: SoundEngine }).__sound = sound; // inspection tooling
const menu = new Menu(app);
Object.assign(window, { __mesh: mesh, __phone: phone, __game: () => game }); // inspection tooling

// Audio unlock on first interaction
window.addEventListener("pointerdown", () => sound.unlock());
window.addEventListener("keydown", e => {
  sound.unlock();
  if (e.target instanceof HTMLInputElement) return; // typing a name must not mute the game
  if (e.code === "KeyM") {
    sound.setEnabled(!sound.enabled);
    hud.flash(sound.enabled ? "Sound on" : "Sound off");
  }
  if (e.code === "KeyB") {
    sound.setMusicEnabled(!sound.musicEnabled);
    hud.flash(sound.musicEnabled ? "Music on" : "Music off");
  }
});

/* ── State ───────────────────────────────────────────────── */

let myId = "";
let roomCode = "";
let curTrackId = "sunset-ridge";
let laps = 3;
let view: SceneView | null = null;
let racing = false;
let localFinished = false;
let isHost = false;
let lastThrottle = 0;
let prevSpeed: number | null = null;
let lastImpactAt = 0;
const nameById = new Map<string, string>();
const carById = new Map<string, number>();
/** Race screen is up (countdown, racing or results); otherwise the menu backdrop is drawn. */
let inRace = false;
let lastSnap: SnapshotMsg | null = null;
let lastResults: ResultsMsg["standings"] | null = null;
let raceEndMs = 0;
let raceStartMs = 0;
let bestLapMs = 0;
/** The local driver beat their best lap on this track in this race. */
let newRecord = false;
let storedLanUrl: string | null = null;
let serverBuild: { commit?: string; head?: string; stale?: boolean; version?: string; clientAsset?: string } | null = null;

function shortCommit(c?: string): string {
  return c && c !== "unknown" ? c.slice(0, 7) : "?";
}

/* ── Build / version check against the server ─────────────── */

{
  fetch("/health")
    .then((r) => (r.ok ? (r.json() as Promise<typeof serverBuild>) : null))
    .then((h) => {
      if (!h || typeof h !== "object" || !h.commit) return;
      serverBuild = h;
      (window as unknown as { __build?: unknown }).__build = { client: APP_COMMIT, server: h };
      if (h.commit !== APP_COMMIT || h.stale) {
        console.warn("[racer] build mismatch", {
          client: APP_COMMIT_SHORT,
          server: shortCommit(h.commit),
          head: shortCommit(h.head),
          stale: h.stale,
        });
      }
    })
    .catch(() => {});
}

/* ── Room URL (`/room/<CODE>`) + refresh/resume tokens ───── */

const ROOM_PATH_RE = /^\/room\/([A-Za-z0-9]{1,12})\/?$/;

function roomCodeFromPath(): string | null {
  const m = ROOM_PATH_RE.exec(location.pathname);
  return m ? m[1].toUpperCase() : null;
}

function setRoomUrl(code: string | null): void {
  try {
    const next = code ? `/room/${code}` : "/";
    if (location.pathname !== next) history.replaceState(null, "", next + location.search);
  } catch { /* ignore */ }
}

function savedToken(code: string): string | undefined {
  try { return sessionStorage.getItem(`racer-seat-${code}`) ?? undefined; } catch { return undefined; }
}

function rememberToken(code: string, token: string): void {
  try { sessionStorage.setItem(`racer-seat-${code}`, token); } catch { /* ignore */ }
}

function savedName(): string {
  try { return localStorage.getItem("racer-name")?.trim() ?? ""; } catch { return ""; }
}

/* ── LAN URL fetch (done once) ───────────────────────────── */

fetch("/lan").then(r => r.json() as Promise<{ url: string | null }>)
  .then(d => { storedLanUrl = d.url; })
  .catch(() => {});

/* ── Touch overlay init (always created, hidden unless used) */

initTouchOverlay();

/* ── Menu callbacks ──────────────────────────────────────── */

menu.setCallbacks({
  onJoin(req) {
    if (req.mode !== "multi" && !req.roomCode) {
      game = LocalGame.create(req, onMessage);
      game.open();
      return;
    }
    net
      .connect()
      .then(() => net.send({ t: "join", name: req.name, roomCode: req.roomCode, trackId: req.trackId, mode: req.mode, bots: req.bots, car: req.car, token: req.token ?? savedToken(req.roomCode ?? "") }))
      .catch(() => menu.showError("Could not reach server"));
  },
  onPreview() {
    if (!inRace) previewSoon();
  },
  onStart() {
    // phones/tablets: hide the browser chrome and pin landscape (needs this tap as the gesture)
    if (isTouchDevice()) void goFullscreenLandscape();
    game?.start();
  },
  onReady(on) {
    if (on && isTouchDevice()) void goFullscreenLandscape();
    net.send({ t: "ready", on });
  },
  onCar(car) {
    net.send({ t: "car", car });
  },
  onTrack(trackId) {
    net.send({ t: "track", trackId });
  },
  onLeave: () => goHome(),
  onSettings: showSettings,
  onRequestPair() {
    phone.start();
  },
});

function showSettings() {
  openSettings(app, { sound, inRace, onQuality: () => { if (!inRace) previewSoon(); } });
}

/** Buzz whatever the player is holding. */
function rumble(ms: number) {
  if (!settings.vibration) return;
  phone.rumble(ms);
  if (menu.controller === "onscreen") navigator.vibrate?.(Math.round(ms));
}

/* ── Phone controller status ─────────────────────────────── */

/** Address other devices can open (on localhost: this computer's LAN address). */
function shareOrigin(): string {
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  return local && storedLanUrl ? storedLanUrl : location.origin;
}

let phoneLost = false;
phone.onChange = () => {
  if (phone.code) menu.setPair(phone.code, `${shareOrigin()}/controller.html?code=${phone.code}`);
  menu.setPhoneConnected(phone.connected);
  const lost = racing && menu.controller === "phone" && !phone.connected;
  if (lost !== phoneLost) {
    phoneLost = lost;
    hud.connection(lost ? `Phone disconnected. Open the controller again (code ${phone.code}).` : null);
  }
};

/* ── Reconnect to the same seat after a dropped connection ─ */

const RECONNECT_FOR_MS = 120_000; // during a race the seat stays until the end
let reconnecting = false;
/** Dropped and not seated again yet: hold the car, inputs would go nowhere. */
let unseated = false;

net.onDrop = () => {
  if (!roomCode) return;
  unseated = true;
  void reconnect();
};

async function reconnect(): Promise<void> {
  if (reconnecting) return;
  reconnecting = true;
  hud.connection("Connection lost. Reconnecting...");
  const until = performance.now() + RECONNECT_FOR_MS;
  while (roomCode && performance.now() < until) {
    try {
      await net.connect();
      if (!roomCode) { net.close(); break; } // left meanwhile
      net.send({ t: "join", name: savedName() || "Racer", roomCode, token: savedToken(roomCode) });
      reconnecting = false;
      return; // the banner clears on "joined"
    } catch {
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  reconnecting = false;
  if (roomCode) hud.connection("Could not reconnect. Press Esc to leave.");
}

/* ── Network message router ──────────────────────────────── */

net.on(onMessage);
function useTrack(id: string): void {
  curTrackId = id;
  hud.setTrack(sampleTrack(getTrack(id), 24));
  netstate.track = predictionTrack(id);
  laps = getTrack(id).laps;
}

function onMessage(msg: ServerMsg): void {
  switch (msg.t) {
    case "joined": {
      hud.connection(null);
      unseated = false;
      netstate.reset();
      predictor?.reset();
      myId = msg.playerId;
      roomCode = msg.roomCode;
      useTrack(msg.trackId);
      nameById.clear();
      rememberPlayers(msg.players);
      isHost = msg.hostId === myId;
      netstate.setLocalId(myId);
      if (msg.token) rememberToken(roomCode, msg.token);
      setRoomUrl(roomCode);
      if (msg.phase === "racing") {
        // page was refreshed mid-race: the server kept our seat and car
        enterRacingUi(msg.raceStartedAt, racing);
      } else if (msg.phase === "countdown") {
        // the server sends the remaining countdown right after joined
      } else if (msg.phase === "finished") {
        // the server sends the results right after joined
      } else {
        if (inRace) leaveRaceScreen();
        previewSoon();
        if (msg.mode === "multi") menu.showWaiting({ myId, roomCode, url: `${shareOrigin()}/room/${roomCode}`, trackId: msg.trackId, players: msg.players, hostId: msg.hostId });
        else menu.showController({ myId, roomCode, mode: msg.mode, players: msg.players, hostId: msg.hostId });
      }
      break;
    }

    case "peer":
      if (msg.from) mesh.receive(msg.from, msg.data);
      break;

    case "lobby": {
      rememberPlayers(msg.players);
      if (msg.trackId !== curTrackId) {
        useTrack(msg.trackId); // the host picked another map
        previewSoon();
      }
      menu.setPlayers(msg.players, msg.hostId, msg.trackId);
      isHost = msg.hostId === myId;
      if (msg.phase === "lobby" && inRace && !game) {
        leaveRaceScreen();
        menu.showWaiting({ myId, roomCode, url: `${shareOrigin()}/room/${roomCode}`, trackId: msg.trackId, players: msg.players, hostId: msg.hostId });
        break;
      }
      if (lastResults) showResults(); // the host may have changed
      break;
    }

    case "countdown": {
      menu.starting();
      if (lastResults || (inRace && msg.seconds === 3)) resetForRematch();
      // build the race view on the first countdown message (cars are on the
      // grid and snapshots flow during 3-2-1), not at GO: the menu used to stay
      // up over everything and only the beeps were audible
      ensureRaceView();
      if (msg.seconds === 3) {
        const name = sound.nextTrack();
        if (name && sound.musicEnabled) hud.flashHtml(`${icon("music")} ${escapeHtml(name)}`);
      }
      if (msg.seconds > 0) {
        hud.countdown(String(msg.seconds));
        sound.countdownBeep(false);
      } else {
        hud.countdown("GO!");
        sound.countdownBeep(true);
        enterRacingUi();
      }
      break;
    }

    case "snapshot": {
      // parked cars of offline players are not drawn and can't be hit
      if (!game) netstate.push({ cars: msg.cars.filter((c) => !c.offline) });
      for (const c of msg.cars) {
        const was = lastSnap?.cars.find((o) => o.id === c.id);
        if (was && c.id !== myId && !was.offline !== !c.offline && c.lap < laps) hud.flash(`${nameById.get(c.id) ?? "A player"} ${c.offline ? "went offline" : "is back"}`);
      }
      telemetry.snapshot();
      const local = msg.cars.find(c => c.id === myId);
      if (local && !localFinished && local.lap >= laps) {
        // crossed the line on the last lap: banner + aerial finish shot
        localFinished = true;
        raceEndMs = game ? game.raceMs : performance.now() - raceStartMs;
        hud.finished(local.pos, msg.cars.length);
        view?.startFinishCam({ x: local.x, z: local.z, heading: local.heading, speed: local.speed });
      }
      if (local && predictor && !game && !localFinished) {
        const others = msg.cars
          .filter((c) => c.id !== myId && c.lap < laps && !c.offline)
          .map((c) => ({ x: c.x, z: c.z, heading: c.heading, speed: c.speed, lateral: c.lateral, air: c.air, yawRate: netstate.yawRate(c.id) }));
        predictor.reconcile(local, Date.now(), others);
      }
      lastSnap = msg;
      break;
    }

    case "raceEvent": {
      if (msg.kind === "lap" && msg.playerId === myId) {
        const lapMs = Number(msg.data?.lapMs) || 0;
        const record = lapMs > 0 && (bestLapMs === 0 || lapMs < bestLapMs);
        if (record) {
          saveBest((bestLapMs = lapMs));
          newRecord = true;
        }
        hud.flash(`Lap ${msg.data?.lap}: ${fmtTime(lapMs)}${record ? " - best lap" : ""}`);
        sound.lapChime();
        rumble(80);
      }
      if (msg.kind === "finish" && msg.playerId === myId) hud.flash("Finished!");
      break;
    }

    case "results": {
      racing = false;
      inRace = true;
      sound.musicRacing(false);
      setTouchVisible(false);
      hud.setTouchLayout(false);
      menu.hide();
      lastResults = msg.standings;
      showResults();
      break;
    }

    case "error": {
      if (!myId) setRoomUrl(null);
      if (inRace) hud.connection(`${msg.message}. Press Esc to leave.`);
      else menu.showError(msg.message);
      break;
    }
  }
}

/* ── Helpers ─────────────────────────────────────────────── */

/* ── Main loop ───────────────────────────────────────────── */

let lastFrame = performance.now();
let paused = false;

/**
 * Online, opponents are drawn where they should be by now, a guess that can
 * land inside our car. Draw them touching it instead.
 */
function keepApart(cars: RenderCar[], me: RenderCar): RenderCar[] {
  return cars.map((c) => {
    if (c === me || Math.abs((c.air ?? 0) - (me.air ?? 0)) > 1) return c;
    const a = { x: me.x, z: me.z, heading: me.heading, speed: 0 };
    const b = { x: c.x, z: c.z, heading: c.heading, speed: 0 };
    if (!resolveCarPair(a, b)) return c;
    // the pair is pushed apart half each: give the opponent both halves
    return { ...c, x: b.x + (me.x - a.x), z: b.z + (me.z - a.z) };
  });
}
let resetHeld = false;
let resetDue = false;
function frame(now: number) {
  requestAnimationFrame(frame);
  view?.perf?.frameBegin(now);
  try {
    frameBody(now);
  } finally {
    view?.perf?.frameEnd(racing);
  }
}

function frameBody(now: number) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  // Sample input every frame; the predictor sends one input per simulation step
  const ov = (window as unknown as { __inputOverride?: () => ReturnType<typeof keyboard.sample> }).__inputOverride;
  let inp = ov ? ov() : keyboard.sample();
  // Merge touch overlay input
  const tx = touchInput();
  inp.steer = Math.max(-1, Math.min(1, inp.steer + tx.steer));
  inp.throttle = Math.max(inp.throttle, tx.throttle);
  inp.brake = Math.max(inp.brake, tx.brake);
  inp.handbrake = inp.handbrake || tx.handbrake;
  inp.nitro = inp.nitro || tx.nitro;
  const ph = phone.sample(dt);
  inp.steer = Math.max(-1, Math.min(1, inp.steer + ph.steer));
  inp.throttle = Math.max(inp.throttle, ph.throttle);
  inp.brake = Math.max(inp.brake, ph.brake);
  inp.handbrake = inp.handbrake || ph.handbrake;
  inp.nitro = inp.nitro || ph.nitro;
  // one reset per press, kept until a physics step has used it
  const wantReset = !!(inp.reset || tx.reset || ph.reset);
  if (wantReset && !resetHeld) resetDue = true;
  resetHeld = wantReset;
  inp.reset = resetDue;
  // Free camera: park the car
  if ((window as any).__tuner?.freeCamera) inp = { steer: 0, throttle: 0, brake: 0, handbrake: true, nitro: false };

  if (racing) {
    lastThrottle = inp.throttle;
  } else {
    lastThrottle = 0;
  }

  if (view && !inRace) {
    view.showroom(menu.car, dt, menu.garage);
    updatePerfOverlay(now);
  } else if (view) {
    let cars: RenderCar[] | null;
    if (game) {
      // a local race stops while the pause dialog is up or the phone is away
      paused = racing && (phoneLost || hud.dialogOpen);
      if (!paused && game.step(dt, inp) > 0) resetDue = false;
      cars = game.cars();
    } else cars = unseated ? null : netstate.sample(netstate.now());
    if (cars) {
      if (!game && predictor && racing && !localFinished) {
        const spot = { x: 0, z: 0, heading: 0, speed: 0 };
        predictor.applyTo(spot, 0);
        if (predictor.active) cars = netstate.leadNearby(cars, spot, predictor.leadSec, dt);
        const others = cars.filter((c) => c.id !== myId && c.lap < laps);
        predictor.update(dt, inp, (seq, step, pose) => {
          net.send({ t: "input", ...step, seq, pose });
          mesh.send({ sim: predictor!.simMs, pose, lap: cars!.find((c) => c.id === myId)?.lap ?? 0, boosting: step.nitro && predictor!.nitro > 0 });
          resetDue = false;
          inp.reset = false;
          telemetry.input();
        }, Date.now(), others);
        const li = cars.findIndex((c) => c.id === myId);
        if (li >= 0) {
          // apply to a copy so NetState's own interpolation state isn't mutated
          const predicted = { ...cars[li] };
          predictor.applyTo(predicted, dt);
          cars[li] = predicted;
          cars = keepApart(cars, predicted);
        }
      }
      view.update(cars, myId, dt);
      updatePerfOverlay(now);
      drawHud(now, cars);
      const local = cars.find(c => c.id === myId);
      if (local) {
        if (racing && !localFinished && !paused) {
          trackDrift(local, dt);
          hintReset(local, inp, dt);
        }
        // Client-side collision thud
        if (prevSpeed !== null && racing && dt < 0.1) {
          const drop = prevSpeed - local.speed;
          if (drop > 4 && !resetHeld && now - lastImpactAt > 300) {
            sound.impact(Math.min(1, drop / 20));
            rumble(20 + drop * 4);
            lastImpactAt = now;
          }
        }
        prevSpeed = local.speed;
        sound.update({
          speed: Math.abs(local.speed),
          throttle: lastThrottle,
          boosting: !!local.boosting,
          slip: view.localSlip,
          racing: racing && !paused,
        }, dt);
      }
    }
  }
  telemetry.frame();
}
requestAnimationFrame(frame);

/* ── Telemetry summary interval ──────────────────────────── */

let trackSamples = sampleTrack(getTrack("sunset-ridge"), 24);
function distToCenter(x: number, z: number): number {
  let best = Infinity;
  for (const [sx, sz] of trackSamples) {
    const d = (sx - x) ** 2 + (sz - z) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
setInterval(() => {
  const local = lastSnap?.cars.find((c) => c.id === myId);
  if (!local) return;
  telemetry.second(distToCenter(local.x, local.z), local);
}, 1000);

/* ── World look tuner (dev: F2 toggles, ?tune=1 shows at start) */

let tuner: Tuner | null = null;
let tunerReady = false;
function setupTuner(v: SceneView) {
  if (tunerReady) return;
  tunerReady = true;
  const create = async () => {
    if (tuner) return;
    const { Tuner } = await import("./ui/tuner.js");
    tuner = new Tuner(v, v.worldTune);
    v.onBeforeRender = dt => tuner!.update(dt);
    (window as unknown as { __tuner?: Tuner }).__tuner = tuner;
  };
  if (new URLSearchParams(location.search).has("tune")) void create();
  window.addEventListener("keydown", e => {
    if (e.code === "F2" && !tuner) { e.preventDefault(); void create(); }
  });
}

/* ── Boot ────────────────────────────────────────────────── */

// Show the start screen. No onJoin callback here—joining happens
// when the user presses START from phase 2 (controller-choice screen).
{
  const urlRoom = roomCodeFromPath();
  if (urlRoom && (game = LocalGame.resume(urlRoom, onMessage))) {
    const g = game;
    // after this module has finished loading
    setTimeout(() => {
      g.open();
      if (racing) leaveRace(); // come back paused
    });
  } else if (urlRoom) {
    const nm = savedName();
    if (nm) {
      // a refresh / shared link: reconnect to this room (with our seat token if we had one)
      menu.showStart();
      menu.joinWith({ name: nm, mode: "multi", trackId: "sunset-ridge", bots: 5, level: 1, car: menu.car, roomCode: urlRoom, token: savedToken(urlRoom) });
    } else {
      // no saved driver name yet: remember the room for the start-screen join
      menu.showStart("", urlRoom);
    }
  } else {
    // an invite opened in the browser before the app was installed
    menu.showStart("", isInstalledApp ? takeInvite() : "");
  }
}
startUpdates(() => !inRace && !roomCode && menu.resting && !document.fullscreenElement);

/* ── Menu backdrop: the real track with your car on it ───── */

let previewTimer: ReturnType<typeof setTimeout> | undefined;
function previewSoon() {
  // after the menu has painted: building a world blocks for a few hundred ms
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    if (inRace) return;
    const v = buildView(roomCode ? curTrackId : menu.track);
    applyLook(lookFor(v.trackId), v.renderer, v.scene, v.worldTune, v.shadowsAllowed);
  }, 60);
}
previewSoon();

// phones/tablets play in landscape only
installRotateGuard({ active: isTouchDevice });

/* ── FPS / quality overlay (menu "Show FPS" or ?fps=1) ───── */

let perfEl: HTMLDivElement | null = null;
let perfAt = 0;
function updatePerfOverlay(now: number) {
  let on = new URLSearchParams(location.search).has("fps");
  try { on ||= localStorage.getItem("racer-fps") === "1"; } catch { /* ignore */ }
  if (!on && perfEl) {
    perfEl.remove(); // switched off in the settings
    perfEl = null;
  }
  if (!on || !view || now - perfAt < 500) return;
  perfAt = now;
  if (!perfEl) {
    perfEl = document.createElement("div");
    perfEl.style.cssText =
      "position:fixed;left:50%;bottom:8px;transform:translateX(-50%);z-index:30;pointer-events:none;" +
      "font:600 12px 'Roboto Condensed',monospace;color:#fff;background:rgba(0,0,0,.55);padding:3px 9px;border-radius:6px;white-space:nowrap";
    document.body.appendChild(perfEl);
  }
  const a = view.adaptive;
  const r = view.renderer;
  const c = r.domElement;
  const pl = view.perf?.latest;
  const split = pl ? ` · JS ${pl.jsAvg} ms${pl.gpuAvg != null ? ` · GPU ${pl.gpuAvg} ms` : ""} · ${pl.calls} calls ${Math.round(Number(pl.triangles) / 1000)}k tris` : "";
  const srv = serverBuild
    ? ` · server ${shortCommit(serverBuild.commit)}${serverBuild.stale ? " STALE (restart needed)" : ""}`
    : "";
  perfEl.textContent =
    `${a.fps.toFixed(0)} fps${split} · ${view.quality.level} · ${c.width}x${c.height} (${(r.getPixelRatio()).toFixed(2)}x)` +
    ` · shadows ${r.shadowMap.enabled ? "on" : "off"}${game ? " · local race" : ` · net buffer ${netstate.renderDelayMs.toFixed(0)} ms (jitter ${netstate.jitterMs.toFixed(0)}) · direct ${mesh.status.open}/${mesh.status.total} ${mesh.status.rtt.toFixed(0)} ms`}` +
    ` · build ${APP_COMMIT_SHORT}${srv}`;
}

/* ── on-device performance test (?perftest=1 or menu button) ─ */

function maybeRunPerfTest(v: SceneView) {
  let want = new URLSearchParams(location.search).has("perftest");
  try {
    want ||= localStorage.getItem("racer-perftest") === "1";
    localStorage.removeItem("racer-perftest");
  } catch { /* ignore */ }
  if (!want) return;
  const box = document.createElement("div");
  box.style.cssText =
    "position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:40;pointer-events:auto;" +
    "background:rgba(20,24,30,.9);color:#fff;font:600 16px 'Roboto Condensed',sans-serif;padding:16px 20px;border-radius:12px;min-width:320px;text-align:center";
  box.textContent = "Performance test starts in 3 s - don't touch anything";
  document.body.appendChild(box);
  setTimeout(() => {
    void runPerfTest(v, (msg) => (box.textContent = msg)).then((res) => {
      const base = res[0]?.fps || 1;
      box.style.textAlign = "left";
      box.innerHTML =
        `<div style="font-size:20px;margin-bottom:8px">Performance test results (sent to the developer)</div>` +
        res
          .map((r) => `<div style="display:flex;justify-content:space-between;gap:20px"><span>${r.name}</span>` +
            `<span>${r.fps} fps${r.gpuMs != null ? ` · GPU ${r.gpuMs} ms` : ""} <span style="opacity:.6">(${r.fps >= base ? "+" : ""}${Math.round((r.fps / base - 1) * 100)}%)</span></span></div>`)
          .join("") +
        `<button style="margin-top:12px;padding:8px 18px;border:0;border-radius:8px;background:#e8862e;color:#fff;font:700 15px 'Roboto Condensed'">Close</button>`;
      box.querySelector("button")!.addEventListener("click", () => box.remove());
    });
  }, 3000);
}

/** Start the race view + input/timer state (GO, or resumed mid-race after a refresh). */
function enterRacingUi(raceStartedAtServerMs?: number, resumed = false) {
  racing = true;
  if (resumed) return; // reconnected mid-race: timers and view are already live
  if (menu.controller === "phone") phone.start();
  sound.musicRacing(true);
  raceStartMs = raceStartedAtServerMs
    ? performance.now() - Math.max(0, Date.now() - raceStartedAtServerMs)
    : performance.now();
  bestLapMs = loadBest();
  newRecord = false;
  ensureRaceView();
  setTouchVisible(menu.controller === "onscreen");
  hud.setTouchLayout(menu.controller === "onscreen");
}

/** Build (or rebuild) the 3D world for a track; it doubles as the menu backdrop. */
function buildView(trackId: string): SceneView {
  if (view) {
    if (view.trackId === trackId && view.quality.level === resolveQuality().level) return view;
    view.dispose();
  }
  view = new SceneView(app, trackId);
  app.prepend(view.renderer.domElement); // under the menu and HUD
  view.onTouchdown = (h) => {
    if (!racing) return;
    sound.impact(Math.min(1, 0.25 + h * 0.15));
    rumble(30 + h * 25);
  };
  applyLook(lookFor(trackId), view.renderer, view.scene, view.worldTune, view.shadowsAllowed);
  for (const [id, car] of carById) view.liveries.set(id, car);
  return view;
}

/** Switch from the menu to the race (first countdown message, or a resumed race). */
function ensureRaceView() {
  menu.hide();
  if (inRace) return;
  inRace = true;
  const v = buildView(curTrackId);
  v.resetRace();
  predictor = new LocalPredictor(predictionTrack(curTrackId));
  predictor.onContact = (id, dvx, dvz) => mesh.pushed(id, dvx, dvz);
  (window as unknown as { __predictor?: LocalPredictor }).__predictor = predictor;
  setupTuner(v);
  v.perf = new PerfMonitor(v, () => ({
    netDelayMs: Math.round(netstate.renderDelayMs),
    jitterMs: Math.round(netstate.jitterMs),
    track: curTrackId,
    local: !!game,
  }));
  maybeRunPerfTest(v);
  hud.showExit(() => leaveRace());
}

/** New race in the same room: clear everything the last one left behind. */
function resetForRematch() {
  lastResults = null;
  localFinished = false;
  lastSnap = null;
  prevSpeed = null;
  netstate.reset();
  predictor?.reset();
  view?.resetRace();
  hud.resetRace();
  hud.showExit(() => leaveRace());
}

/** Results (or a dropped connection) -> waiting room of the same online room. */
function leaveRaceScreen() {
  inRace = racing = localFinished = false;
  lastResults = lastSnap = null;
  prevSpeed = null;
  predictor = null;
  netstate.reset();
  view?.resetRace();
  hud.clear();
  setTouchVisible(false);
  hud.setTouchLayout(false);
  sound.musicRacing(false);
  sound.update({ speed: 0, throttle: 0, boosting: false, slip: 0, racing: false }, 0);
}

function showResults() {
  if (!lastResults) return;
  hud.results(lastResults, {
    myId,
    track: getTrack(curTrackId).name,
    laps,
    newRecord,
    cars: carById,
    thumbs: carThumbs,
    onRestart: isHost ? () => (game ? game.rematch() : net.send({ t: "rematch" })) : undefined,
    restartLabel: game ? undefined : "Back to waiting room",
    waiting: isHost ? undefined : "Waiting for the host to open the waiting room",
    onMenu: goHome,
  });
}

/** Back to the start screen without reloading: a reload drops the browser out of full screen. */
function goHome() {
  if (game) game.discard();
  else net.send({ t: "leave" });
  game = null;
  mesh.sync("", []);
  myId = roomCode = "";
  net.close();
  isHost = unseated = paused = phoneLost = false;
  driftPts = 0;
  leaveRaceScreen();
  if (view) view.perf = null;
  hud.connection(null);
  nameById.clear();
  carById.clear();
  view?.liveries.clear();
  setRoomUrl(null);
  menu.showStart();
  previewSoon();
  checkForUpdate();
}
// a refresh continues the race
window.addEventListener("pagehide", () => game?.save());

/* ── Best laps per track (this device) ───────────────────── */

function loadBest(): number {
  try { return Number(localStorage.getItem(`racer-best2-${curTrackId}`)) || 0; } catch { return 0; }
}
function saveBest(ms: number) {
  try { localStorage.setItem(`racer-best2-${curTrackId}`, String(Math.round(ms))); } catch { /* private mode */ }
}

function rememberPlayers(players: PlayerInfo[]) {
  mesh.sync(myId, game ? [] : players.filter((p) => p.id !== myId && !p.bot && !p.away).map((p) => p.id));
  for (const p of players) {
    nameById.set(p.id, p.name);
    carById.set(p.id, p.car);
    view?.liveries.set(p.id, p.car);
  }
}

/* ── HUD, drawn from the predicted car so it never lags ──── */

let hudAt = 0;
function drawHud(now: number, cars: RenderCar[]) {
  const snap = lastSnap;
  const me = cars.find((c) => c.id === myId);
  const mine = snap?.cars.find((c) => c.id === myId);
  if (!snap || !me || !mine || now - hudAt < 30) return;
  hudAt = now;
  const at = new Map(cars.map((c) => [c.id, c]));
  hud.updateRace({
    speedMs: me.speed, lap: mine.lap, laps,
    pos: mine.pos, count: snap.cars.length,
    timeMs: racing && !localFinished ? (game ? game.raceMs : now - raceStartMs) : raceEndMs, bestLapMs,
    cp: mine.cp, cpTotal: snap.cpTotal,
    nitro: !game && predictor?.active ? predictor.nitro : mine.nitro, boosting: !!me.boosting,
    board: [...snap.cars]
      .sort((a, b) => a.pos - b.pos)
      .map((c) => ({ rank: c.pos, name: nameById.get(c.id) ?? c.id.slice(0, 4), isMe: c.id === myId, gapMs: c.gapMs, offline: !!c.offline })),
    cars: snap.cars.filter((c) => !c.offline).map((c) => {
      const r = at.get(c.id) ?? c;
      return { id: c.id, color: LIVERIES[carById.get(c.id) ?? 0].paint, x: r.x, z: r.z, isMe: c.id === myId, heading: r.heading, prog: c.prog };
    }),
  });
}

/** Standing still with the gas down: say how to get going again. */
let stuckFor = 0;
function hintReset(me: RenderCar, inp: { throttle: number }, dt: number) {
  stuckFor = inp.throttle > 0.5 && Math.abs(me.speed) < 1.5 ? stuckFor + dt : 0;
  if (stuckFor < 2) return;
  stuckFor = -6;
  hud.flash(menu.controller === "keyboard" ? "Stuck? Press R to get back on the track" : "Stuck? Tap the reset button");
}

/** Points for holding a slide; drifting also charges nitro (shared physics). */
let driftPts = 0;
let driftGap = 0;
function trackDrift(me: RenderCar, dt: number) {
  if (Math.abs(me.lateral ?? 0) > 1.2 && me.speed > 8) {
    driftPts += Math.abs(me.lateral!) * me.speed * dt * 2;
    driftGap = 0;
    if (driftPts > 20) hud.drift(Math.round(driftPts), false);
  } else if (driftPts > 0 && (driftGap += dt) > 0.4) {
    hud.drift(driftPts > 20 ? Math.round(driftPts) : 0, true);
    driftPts = 0;
  }
}

/** In-race exit: confirm, then back to the start screen (socket closes, server drops the car). */
function leaveRace() {
  const g = game;
  hud.confirmExit(goHome, showSettings, g ? () => g.restart() : undefined);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

window.addEventListener("keydown", (e) => {
  if (e.code === "Escape" && inRace && !lastResults && !document.getElementById("hudExitDlg")) leaveRace();
});
