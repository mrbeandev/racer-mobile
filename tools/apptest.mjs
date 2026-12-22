// Install page, offline start, auto-update, results screen, leaving in full screen. node apptest.mjs [baseUrl]
import { chromium } from "playwright-core";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const base = process.argv[2] ?? "http://localhost:8788", local = base.includes("localhost"); let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, x); if (!c) bad++; };
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
const AND = "Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36", IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";
const ctx = (o = {}) => b.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, userAgent: AND, ...o });
const asApp = (p) => p.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
const prefs = (p, o) => p.addInitScript((o) => { for (const [k, v] of Object.entries({ "racer-name": "ME", "racer-quality": "low", "racer-track": "sunset-ridge", ...o })) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, o);
// 1. browser on a phone: install page only
{
  const c = await ctx(), p = await c.newPage(), got = []; p.on("request", (r) => got.push(r.url())); p.on("pageerror", (e) => ok("no page error", false, e.message));
  await p.goto(base + "/room/ABCDE"); await p.waitForSelector(".gate"); ok("Android browser: install page, not the game", !(await p.$("#mnNext")) && !got.some((u) => /assets\/main-.*js/.test(u) && !u.includes("sw")), ""); ok("invite code is shown", /ABCDE/.test(await p.innerText(".gate")));
  await p.waitForFunction(() => /home screen/i.test(document.body.innerText), null, { timeout: 8000 }); await p.screenshot({ path: "cap/ap-gate.png" });
  await p.evaluate(() => { const e = new Event("beforeinstallprompt"); e.prompt = async () => { window.__asked = true; }; e.userChoice = Promise.resolve({ outcome: "accepted" }); window.dispatchEvent(e); }); await p.click("#gateInstall"); ok("install button opens the system prompt", await p.evaluate(() => window.__asked) && /is installed/.test(await p.innerText(".gate")));
  const q = await c.newPage(); await asApp(q); await prefs(q, {}); await q.goto(base + "/"); await q.waitForSelector("#mnCode", { state: "attached" }); ok("installed app opens with the invite filled in", (await q.inputValue("#mnCode")) === "ABCDE" && /Join room ABCDE/i.test(await q.innerText("#mnNext")), `${await q.inputValue("#mnCode")} | ${await q.innerText("#mnNext")}`); await c.close();
  const i = await ctx({ userAgent: IOS }), r = await i.newPage(); await r.goto(base + "/"); ok("iPhone: Share > Add to Home Screen", /Add to Home Screen/.test(await r.innerText(".gate"))); await i.close();
  const d = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage(); await d.goto(base + "/"); ok("computer: plays in the browser", await d.waitForSelector("#mnNext", { timeout: 15000 }).then(() => true, () => false)); await d.context().close();
  const k = await ctx(), kp = await k.newPage(); await kp.goto(base + "/controller.html"); ok("phone controller still works in the browser", await kp.isVisible("#codeInput")); await k.close();
}
// 2. app: manifest, offline start, update
{
  const c = await ctx(), p = await c.newPage(); await asApp(p); await prefs(p, { "racer-mode": "solo" }); await p.goto(base + "/");
  const cdp = await c.newCDPSession(p); const m = await cdp.send("Page.getAppManifest"); ok("manifest is valid", !m.errors.length && /manifest/.test(m.url), JSON.stringify(m.errors)); const ie = await cdp.send("Page.getInstallabilityErrors"); ok("Chrome calls it installable", !ie.installabilityErrors.filter((e) => e.errorId !== "in-incognito").length, JSON.stringify(ie.installabilityErrors));
  await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 }); await c.setOffline(true); await p.reload(); ok("starts without internet", await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 40000 }).then(() => true, () => false)); await c.setOffline(false);
  const F = "../client/dist/sw.js";
  if (local && existsSync(F)) {
    const orig = readFileSync(F, "utf8"); await p.reload(); await p.waitForSelector("#mnNext"); await p.evaluate(() => { document.activeElement?.blur(); window.__old = true; });
    const poke = () => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    try {
      // a new version arrives during a race: nothing happens until the player is back in the menu
      await p.click("#mnNext"); await p.click("#mnStart"); await p.waitForFunction(() => window.__game()?.raceMs > 500 && window.__game().raceMs < 1e6, null, { timeout: 30000 });
      writeFileSync(F, orig.replace(/BUILD = "[^"]*"/, 'BUILD = "test-new"')); await poke(); await p.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting, null, { timeout: 40000 }); await p.waitForTimeout(1500);
      ok("update waits while racing", await p.evaluate(() => window.__old === true && window.__game()?.raceMs > 0));
      await p.click('[aria-label="Leave race"]'); await p.click("#hudLeave"); ok("then installs itself in the menu", await p.waitForFunction(() => !window.__old && !!document.querySelector("#mnNext"), null, { timeout: 20000 }).then(() => true, () => false));
      const n = await p.evaluate(async () => { await new Promise((r) => setTimeout(r, 2500)); return performance.getEntriesByType("navigation")[0].type; }); await p.evaluate(() => { window.__once = 1; }); await p.waitForTimeout(2500); ok("no reload loop", await p.evaluate(() => window.__once === 1), n);
    } finally { writeFileSync(F, orig); }
  }
  await c.close();
}
// 3. leaving keeps full screen and a clean menu; the next race works. 4. results screen on every size
{
  const p = await (await b.newContext({ viewport: { width: 844, height: 390 } })).newPage(); p.on("pageerror", (e) => ok("no page error", false, e.message)); await prefs(p, { "racer-mode": "vsai", "racer-controller": "onscreen", "racer-level": "2" }); await p.goto(base + "/"); await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 60000 });
  await p.evaluate(() => { window.__same = true; }); const start = async () => { await p.click("#mnNext"); await p.click("#mnStart"); await p.waitForFunction(() => window.__game()?.raceMs > 1500 && window.__game().raceMs < 1e6, null, { timeout: 30000 }); };
  await start(); await p.evaluate(() => { const x = document.querySelector('[aria-label="Leave race"]'); x.addEventListener("click", () => document.documentElement.requestFullscreen(), { once: true }); }); await p.click('[aria-label="Leave race"]'); await p.waitForFunction(() => !!document.fullscreenElement); await p.click("#hudLeave"); await p.waitForSelector("#mnNext"); await p.waitForTimeout(1500);
  ok("leaving keeps full screen, no reload", await p.evaluate(() => window.__same && !!document.fullscreenElement && location.pathname === "/")); ok("menu is clean", await p.evaluate(() => window.__view.cars.size === 1 && !window.__game() && !document.querySelector('[aria-label="Leave race"],#hudExitDlg') && document.querySelector('[data-key="gas"]').getBoundingClientRect().width === 0 && !/POS|KM\/H/.test(document.body.innerText)));
  await start(); await p.keyboard.press("Escape"); ok("next race works and Esc pauses", await p.isVisible("#hudExitDlg")); await p.keyboard.press("Escape"); await p.evaluate(() => document.exitFullscreen());
  await p.evaluate(() => { const g = window.__game(), r = g.room; let t = 100000; for (const q of r.players.values()) { q.car.lap = 3; q.car.finished = true; q.car.finishTimeMs = t += 1234; q.car.bestLapMs = 33000 + (t % 7000); q.car.lapTimes = [1, 1, 1]; } });
  await p.waitForSelector(".res"); await p.waitForTimeout(1200); const times = await p.evaluate(() => [...document.querySelectorAll(".res .rows .r span:nth-of-type(1)")].map((e) => e.innerText)); ok("results list everybody in order", times.length === 6 && times.slice(1).every((t, i) => i === 0 || parseFloat(t) > parseFloat(times[i])), times.join(" "));
  ok("no banner over the results", !(await p.evaluate(() => /Waiting for the other|^FINISHED$/m.test(document.body.innerText))));
  for (const [w, h] of [[844, 390], [667, 375], [932, 430], [568, 320], [1180, 760], [1600, 900], [390, 844]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(250); const o = await p.evaluate(() => ["#resAgain", "#resMenu", ".res .place", ".res .stats", ".res .list .cap", ".res .rows"].filter((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.height < 8; }).join(" ")); const cut = await p.evaluate(() => [...document.querySelectorAll(".res .rows b")].filter((e) => e.clientWidth < 60).length); ok(`results fit ${w}x${h}`, !o && !cut, `${o} ${cut ? cut + " names cut" : ""}`); await p.screenshot({ path: `cap/ap-res-${w}.png` }); }
  await p.setViewportSize({ width: 844, height: 390 }); await p.click("#resAgain"); ok("race again", await p.waitForFunction(() => !document.querySelector(".res") && window.__game().raceMs < 20000, null, { timeout: 15000 }).then(() => true, () => false)); await p.context().close();
}
await b.close(); console.log(bad ? `${bad} FAILED` : "ALL PASS"); process.exit(bad ? 1 : 0);
