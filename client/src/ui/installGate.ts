import "@fontsource/roboto-condensed/400.css";
import "@fontsource/roboto-condensed/700.css";
import { isIos, keepInvite } from "../platform.js";
import { roomCodeIn } from "../roomLink.js";
import { startUpdates } from "../update.js";
import { icon } from "./icons.js";

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const CSS = `
.gate{position:fixed;inset:0;overflow-y:auto;display:flex;background:radial-gradient(ellipse at 50% 35%,#33404f,#12161c 75%);color:#fff;font-family:'Roboto Condensed','Arial Narrow',system-ui,sans-serif;text-align:center}
.gate *{box-sizing:border-box}
.gate>div{margin:auto;padding:24px 22px;width:min(440px,100%);display:flex;flex-direction:column;align-items:center;gap:14px}
.gate img{width:112px;height:112px;border-radius:26px;box-shadow:0 8px 28px rgba(0,0,0,.45)}
.gate h1{margin:0;font-size:36px;letter-spacing:2px;text-transform:uppercase}.gate h1 span{color:#e8862e}
.gate p{margin:0;font-size:17px;line-height:1.4;color:rgba(255,255,255,.8)}
.gate button,.gate a{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;padding:15px;border:0;border-radius:12px;background:#e8862e;color:#fff;font:700 20px 'Roboto Condensed',system-ui,sans-serif;letter-spacing:.5px;text-decoration:none}
.gate button:disabled{opacity:.5}
.gate ol{margin:0;padding:14px 16px 14px 38px;width:100%;text-align:left;font-size:17px;line-height:1.7;background:rgba(68,80,96,.55);border-radius:12px}
.gate .room{padding:10px 16px;border-radius:12px;background:rgba(232,134,46,.2);border:2px solid #e8862e}
.gate .room b{letter-spacing:5px;font-size:24px;margin-left:6px}
@media (orientation:landscape) and (max-height:480px){.gate>div{width:min(560px,100%);gap:9px;padding:12px 22px}.gate img{width:64px;height:64px;border-radius:15px}.gate h1{font-size:26px}}
`;

/** Shown on phones and tablets instead of the game: how to get the app. */
export function showInstallGate(container: HTMLElement): void {
  const st = document.createElement("style");
  st.textContent = CSS;
  document.head.appendChild(st);
  const room = roomCodeIn(location.pathname.startsWith("/room/") ? location.href : "") ?? "";
  if (room) keepInvite(room);
  const el = document.createElement("div");
  el.className = "gate";
  container.appendChild(el);

  let ask: InstallPrompt | null = null;
  let state: "wait" | "ask" | "manual" | "done" = "wait";
  const inApp = /; wv\)|FBAN|FBAV|Instagram|Line\//.test(navigator.userAgent);

  const steps = (): string => {
    if (isIos)
      return `<ol><li>Tap the <b>Share</b> button of your browser</li><li>Choose <b>Add to Home Screen</b></li><li>Open <b>Poly Racing</b> from your home screen</li></ol>`;
    if (inApp)
      return `<p>This built-in browser can't install apps.</p><a href="intent://${location.host}${location.pathname}#Intent;scheme=https;package=com.android.chrome;end">Open in Chrome</a>`;
    return `<ol><li>Open the browser menu (three dots)</li><li>Tap <b>Add to home screen</b> or <b>Install app</b></li><li>Open <b>Poly Racing</b> from your home screen</li></ol>
      <p>Already installed? Open it from your home screen.</p>`;
  };
  const paint = () => {
    el.innerHTML = `<div><img src="/icons/icon-192.png" alt=""><h1>Poly <span>Racing</span></h1>
      ${state === "done"
        ? `<p>Poly Racing is installed. Open it from your home screen to play.</p>`
        : `<p>On phones and tablets the game runs as an app: full screen, faster to open, and always up to date.</p>
           ${state === "ask" ? `<button id="gateInstall">${icon("smartphone", 22)} Install the app</button>` : state === "manual" ? steps() : `<button disabled>Checking...</button>`}`}
      ${room ? `<p class="room">Your invite: room<b>${room}</b></p>${isIos ? "<p>Enter this code in the app under Multiplayer.</p>" : ""}` : ""}</div>`;
    el.querySelector("#gateInstall")?.addEventListener("click", () => void install());
  };
  const install = async () => {
    const p = ask;
    if (!p) return;
    ask = null; // a prompt works once
    await p.prompt();
    const accepted = (await p.userChoice).outcome === "accepted";
    if (state === "ask") state = accepted ? "done" : "manual";
    paint();
  };
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    ask = e as InstallPrompt;
    state = "ask";
    paint();
  });
  window.addEventListener("appinstalled", () => { state = "done"; paint(); });
  if (isIos || inApp) state = "manual";
  else {
    // Chrome offers the install a moment after loading, and never when the app is already there
    setTimeout(() => { if (state === "wait") { state = "manual"; paint(); } }, 4000);
    const nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> };
    nav.getInstalledRelatedApps?.().then((apps) => { if (apps.length) { state = "done"; paint(); } }, () => { /* unsupported */ });
  }
  paint();
  startUpdates(() => true);
}
