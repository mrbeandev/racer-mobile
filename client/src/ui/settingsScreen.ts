import { changeSettings, resetSettings, settings, type Settings } from "../settings.js";
import type { SoundEngine } from "../audio/sound.js";
import { detectLevel, qualityPref, saveQualityPref, type QualityPref } from "../render/quality.js";
import { goFullscreenLandscape, isTouchDevice } from "./rotate.js";
import { icon } from "./icons.js";
import { isInstalledApp } from "../platform.js";

const FONT = "'Roboto Condensed', 'Arial Narrow', sans-serif";
const ACCENT = "#e8862e";

const CSS = `
.mnset{position:fixed;inset:0;z-index:35;display:flex;flex-direction:column;background:#171c24;color:#fff;font-family:${FONT};pointer-events:auto}
.mnset *{box-sizing:border-box}
.mnset header{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding:12px max(20px,env(safe-area-inset-right)) 12px max(20px,env(safe-area-inset-left))}
.mnset h2{margin:0;font-size:26px;text-transform:uppercase;letter-spacing:1px}
.mnset .btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;background:rgba(255,255,255,.12);border:0;border-radius:8px;color:#fff;font:700 16px ${FONT};padding:10px 15px;cursor:pointer}
.mnset header .btn:first-child{justify-self:start}.mnset header .btn:last-child{justify-self:end}
.mnset .body{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(330px,100%),1fr));align-content:start;gap:14px;width:min(1080px,100%);margin:0 auto;padding:4px max(20px,env(safe-area-inset-right)) 24px max(20px,env(safe-area-inset-left))}
.mnset section{background:rgba(68,80,96,.5);border-radius:12px;padding:12px 16px 8px}
.mnset h3{margin:0 0 4px;display:flex;align-items:center;gap:8px;font-size:18px;text-transform:uppercase;letter-spacing:.5px;color:${ACCENT}}
.mnset .line{display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:50px;font-size:17px}
.mnset .line+.line{border-top:1px solid rgba(255,255,255,.09)}
.mnset .line small{display:block;font-size:13px;color:rgba(255,255,255,.6)}
.mnset .line.off{opacity:.45}
.mnset .sw{flex:none;width:56px;height:32px;padding:0;border:0;border-radius:16px;background:rgba(255,255,255,.22);position:relative;cursor:pointer;transition:background .12s}
.mnset .sw::after{content:"";position:absolute;left:4px;top:4px;width:24px;height:24px;border-radius:50%;background:#fff;transition:transform .12s}
.mnset .sw[aria-checked=true]{background:${ACCENT}}.mnset .sw[aria-checked=true]::after{transform:translateX(24px)}
.mnset .pick{display:flex;gap:5px}
.mnset .pick button{min-width:58px;padding:9px 9px;border-radius:7px;border:1px solid rgba(255,255,255,.22);background:transparent;color:#fff;font:700 15px ${FONT};cursor:pointer}
.mnset .pick button.on{background:${ACCENT};border-color:${ACCENT}}
.mnset input[type=range]{width:min(190px,42vw);height:32px;accent-color:${ACCENT};cursor:pointer}
.mnset select{max-width:200px;padding:9px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.2);background:#3b4554;color:#fff;font:600 16px ${FONT}}
@media (max-height:480px){.mnset header{padding-top:7px;padding-bottom:7px}.mnset h2{font-size:20px}}
`;

export interface SettingsDeps {
  sound: SoundEngine;
  /** The world can't be rebuilt in the middle of a race. */
  inRace: boolean;
  onQuality(): void;
}

const flag = (k: string): boolean => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
const setFlag = (k: string, on: boolean): void => { try { localStorage.setItem(k, on ? "1" : "0"); } catch { /* private mode */ } };

/** Full-screen settings page over the menu or a paused race. Everything applies at once. */
export function openSettings(container: HTMLElement, d: SettingsDeps): void {
  if (document.querySelector(".mnset")) return;
  if (!document.getElementById("mnset-css")) {
    const st = document.createElement("style");
    st.id = "mnset-css";
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const el = document.createElement("div");
  el.className = "mnset";
  container.appendChild(el);

  const line = (name: string, control: string, note = "", off = false) =>
    `<div class="line ${off ? "off" : ""}"><span>${name}${note ? `<small>${note}</small>` : ""}</span>${control}</div>`;
  const sw = (id: string, on: boolean, name: string) => `<button type="button" class="sw" role="switch" id="${id}" aria-checked="${on}" aria-label="${name}"></button>`;
  const range = (k: "musicVolume" | "effectsVolume", name: string) =>
    `<input type="range" min="0" max="100" step="5" data-vol="${k}" value="${Math.round(settings[k] * 100)}" aria-label="${name}">`;
  const pick = (k: keyof Settings, opts: [string, string][]) =>
    `<div class="pick" data-pick="${k}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${settings[k] === v ? "on" : ""}">${l}</button>`).join("")}</div>`;

  const paint = () => {
    const top = el.querySelector(".body")?.scrollTop ?? 0;
    const s = d.sound, all = s.enabled, q = qualityPref();
    const touch = isTouchDevice();
    el.innerHTML = `<header><button class="btn" type="button" id="stBack">${icon("arrowLeft")} Back</button><h2>Settings</h2><button class="btn" type="button" id="stReset">${icon("restart")} Defaults</button></header>
      <div class="body">
      <section><h3>${icon("music")} Sound</h3>
        ${line("Mute everything", sw("stMute", !all, "Mute everything"))}
        ${line("Music", sw("stMusic", s.musicEnabled, "Music"), "", !all)}
        ${line("Music volume", range("musicVolume", "Music volume"), "", !all || !s.musicEnabled)}
        ${line("Effects volume", range("effectsVolume", "Effects volume"), "Engine, tyres, crashes, beeps", !all)}
      </section>
      <section><h3>${icon("gauge")} Driving</h3>
        ${line("Steering", pick("steering", [["soft", "Soft"], ["normal", "Normal"], ["quick", "Quick"]]), "Keys and buttons, not tilt")}
        ${line("Camera", pick("camera", [["close", "Close"], ["normal", "Normal"], ["far", "Far"]]))}
        ${line("Speed", pick("units", [["kmh", "km/h"], ["mph", "mph"]]))}
        ${touch ? line("Button size", pick("buttons", [["small", "Small"], ["normal", "Normal"], ["large", "Large"]]), "On-screen keys") : ""}
        ${line("Vibration", sw("stVib", settings.vibration, "Vibration"), "Crashes and landings, on phones that support it")}
      </section>
      <section><h3>${icon("maximize")} Graphics</h3>
        ${line("Quality", `<select id="stQuality" ${d.inRace ? "disabled" : ""}>${(
          [["auto", `Auto (${detectLevel()})`], ["high", "High"], ["medium", "Medium"], ["low", "Low"]] as [QualityPref, string][]
        ).map(([v, l]) => `<option value="${v}" ${v === q ? "selected" : ""}>${l}</option>`).join("")}</select>`, d.inRace ? "Change it from the main menu" : "Lower it if the game stutters", d.inRace)}
        ${document.fullscreenEnabled && !isInstalledApp ? line("Full screen", sw("stFull", !!document.fullscreenElement, "Full screen")) : ""}
        ${line("Show FPS", sw("stFps", flag("racer-fps"), "Show FPS"))}
        ${line("Performance test", sw("stPerf", flag("racer-perftest"), "Performance test"), "Runs 40 s when the next race starts")}
      </section></div>`;
    el.querySelector(".body")!.scrollTop = top;
  };
  paint();

  const close = () => {
    el.remove();
    window.removeEventListener("keydown", onKey, true);
    document.removeEventListener("fullscreenchange", paint);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.code === "Escape") { e.stopPropagation(); close(); }
  };
  window.addEventListener("keydown", onKey, true);
  document.addEventListener("fullscreenchange", paint);

  el.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    const group = b.closest<HTMLElement>("[data-pick]");
    if (group) changeSettings({ [group.dataset.pick!]: b.dataset.v });
    else if (b.id === "stBack") return close();
    else if (b.id === "stMute") d.sound.setEnabled(!d.sound.enabled);
    else if (b.id === "stMusic") d.sound.setMusicEnabled(!d.sound.musicEnabled);
    else if (b.id === "stVib") {
      changeSettings({ vibration: !settings.vibration });
      if (settings.vibration) navigator.vibrate?.(60);
    } else if (b.id === "stFps") setFlag("racer-fps", !flag("racer-fps"));
    else if (b.id === "stPerf") setFlag("racer-perftest", !flag("racer-perftest"));
    else if (b.id === "stFull") {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void goFullscreenLandscape();
      return; // repainted by fullscreenchange
    } else if (b.id === "stReset") {
      resetSettings();
      d.sound.setEnabled(true);
      d.sound.setMusicEnabled(true);
      setFlag("racer-fps", false);
      setFlag("racer-perftest", false);
      if (!d.inRace && qualityPref() !== "auto") {
        saveQualityPref("auto");
        d.onQuality();
      }
    }
    paint();
  });
  el.addEventListener("input", (e) => {
    const k = (e.target as HTMLElement).dataset.vol;
    if (k) changeSettings({ [k]: Number((e.target as HTMLInputElement).value) / 100 });
  });
  el.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.vol === "effectsVolume") d.sound.lapChime(); // hear the new level
    if (t.id === "stQuality") {
      saveQualityPref(t.value as QualityPref);
      d.onQuality();
    }
  });
}
