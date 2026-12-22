// Phone controller end to end: real multi-touch on a phone page driving a race on a game page.
// node padtest.mjs [baseUrl]
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:8788";
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, x); if (!c) bad++; };
for (const mode of ["vsai", "multi"]) {
  const g = await b.newPage({ viewport: { width: 640, height: 360 } }); g.on("pageerror", (e) => ok("no page error", false, e.message));
  await g.addInitScript((m) => { localStorage.setItem("racer-name", "PAD"); localStorage.setItem("racer-mode", m); localStorage.setItem("racer-bots", "3"); localStorage.setItem("racer-controller", "phone"); }, mode);
  await g.goto(base + "/?quality=low"); await g.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 60000 });
  await g.click("#mnNext"); await g.waitForSelector(".code"); const code = await g.innerText(".code");
  const c = await b.newContext({ viewport: { width: 800, height: 360 }, hasTouch: true, isMobile: true, permissions: ["accelerometer", "gyroscope", "magnetometer"] });
  let p = await c.newPage(); p.on("pageerror", (e) => ok("no phone error", false, e.message));
  await p.goto(`${base}/controller.html?code=${code}`); await p.waitForSelector("#pads.on");
  ok(mode + " game shows phone connected", await g.waitForFunction(() => /Phone connected/.test(document.body.innerText), null, { timeout: 5000 }).then(() => true, () => false));
  let cdp = await c.newCDPSession(p);
  const at = async (id, k) => { const r = await p.locator("#" + id).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, id: k }; };
  const touch = (type, ...pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts });
  const L = await at("left", 2), R = await at("right", 2), G = await at("gas", 1), B = await at("brake", 1);
  if (mode === "vsai") for (const [w, h] of [[667, 375], [932, 430], [1180, 760], [800, 360]]) {
    await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); await p.screenshot({ path: `cap/pad-${w}.png` });
    const clash = await p.evaluate(() => { const c = [...document.querySelectorAll(".pad")].map((e) => { const r = e.getBoundingClientRect(); return [e.id, (r.left + r.right) / 2, (r.top + r.bottom) / 2, r.width / 2, r]; }); const bar = document.querySelector("#bar").getBoundingClientRect().bottom, out = [];
      c.forEach(([n, x, y, s, r], i) => { if (r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || r.top < bar) out.push(n + " off"); c.slice(i + 1).forEach(([m, a, b, t]) => Math.hypot(x - a, y - b) < s + t && out.push(n + "/" + m)); }); return out.join(" "); });
    ok(`pad layout ${w}x${h}`, !clash, clash);
  }
  if (mode === "multi") { // an online race needs a second person
    const o = await (await b.newContext({ viewport: { width: 320, height: 200 } })).newPage();
    await o.addInitScript(() => { localStorage.setItem("racer-name", "OTHER"); window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 250); });
    await o.goto(`${base}/room/${await g.innerText(".rcode")}?quality=low`); await o.click("#mnReady", { timeout: 30000 }); await g.click("#mnReady");
  } else await g.click("#mnStart");
  await g.waitForFunction(() => /\d+:\d\d\.\d/.test(document.body.innerText) && !/00:00\.00/.test(document.body.innerText), null, { timeout: 20000 });
  // heading of my drawn car + the input the game is using
  await g.evaluate(() => { window.__me = () => { const v = window.__view; const id = v.localId; const r = v.cars.get(id).group; return { h: r.rotation.y, x: r.position.x, z: r.position.z }; }; });
  const me = () => g.evaluate(() => window.__me()); const inp = () => g.evaluate(() => { const l = window.__phone.last; return l ? [l.steer, l.throttle, l.brake] : null; });
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  await touch("touchStart", G); await p.waitForTimeout(1200); let a = await me();
  await touch("touchStart", G, L); await p.waitForTimeout(500); let q = await me();
  ok(mode + " gas held + left turns left", wrap(q.h - a.h) > 0.15, `${wrap(q.h - a.h).toFixed(2)} rad, input ${await inp()}`);
  ok(mode + " gas still on while steering", (await inp())?.[1] === 1);
  await touch("touchMove", G, R); await p.waitForTimeout(800); a = await me();
  ok(mode + " slide finger to right steers right", String(await inp()) === "1,1,0" && (mode === "vsai" || wrap(a.h - q.h) < -0.15), `${wrap(a.h - q.h).toFixed(2)} rad`);
  await touch("touchEnd", R); await p.waitForTimeout(200); ok(mode + " lifting steer keeps gas", String(await inp()) === "0,1,0", String(await inp()));
  await touch("touchMove", B); await p.waitForTimeout(200); ok(mode + " slide gas to brake", String(await inp()) === "0,0,1", String(await inp()));
  await touch("touchEnd"); await touch("touchStart", { x: G.x - 5, y: G.y + 78, id: 4 }); await p.waitForTimeout(200); ok(mode + " near miss still presses gas", String(await inp()) === "0,1,0", String(await inp()));
  await touch("touchEnd"); await p.waitForTimeout(200); ok(mode + " all released", String(await inp()) === "0,0,0");
  console.log("  direct link:", await g.evaluate(() => window.__phone.direct));
  // tilt: hold phone in landscape (screen angle forced), roll right
  await p.evaluate(() => { Object.defineProperty(screen.orientation, "angle", { value: 90, configurable: true }); });
  await p.tap("#tilt"); await p.waitForTimeout(400); const roll = (d) => p.evaluate((d) => { const r = Math.PI / 180, s = Math.sin(d * r), k = Math.cos(d * r), sy = k * Math.sin(40 * r), sz = k * Math.cos(40 * r); window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: Math.asin(s) / r, gamma: Math.atan2(-sy, sz) / r })); }, d);
  await roll(0); for (let i = 0; i < 12; i++) await roll(25); await p.waitForTimeout(150); ok(mode + " tilt right steers right", (await inp())[0] > 0.5, String(await inp()));
  await touch("touchStart", { ...L, id: 3 }); await p.waitForTimeout(150); ok(mode + " arrows override tilt", (await inp())[0] === -1); await touch("touchEnd");
  // phone page closed mid-race, then opened again
  await touch("touchStart", G); await p.waitForTimeout(100); await p.close(); await g.waitForTimeout(900);
  ok(mode + " phone gone: banner", await g.evaluate(() => /Phone disconnected/.test(document.body.innerText)));
  if (mode === "vsai") { a = await me(); await g.waitForTimeout(500); q = await me(); ok("race waits for the phone", Math.hypot(a.x - q.x, a.z - q.z) < 0.01); }
  p = await c.newPage(); await p.goto(`${base}/controller.html?code=${code}`); await p.waitForSelector("#pads.on"); await g.waitForTimeout(500);
  ok(mode + " phone back: banner gone", !(await g.evaluate(() => /Phone disconnected/.test(document.body.innerText))));
  // game page refreshed mid-race
  await g.reload(); await g.waitForFunction(() => window.__phone?.connected, null, { timeout: 15000 }).catch(() => {});
  ok(mode + " refresh keeps the phone", await g.evaluate(() => window.__phone.connected));
  if (mode === "vsai") { ok("refresh resumes paused", await g.evaluate(() => /Paused/.test(document.body.innerText))); await g.click("#hudStay"); }
  cdp = await c.newCDPSession(p); await g.waitForFunction(() => window.__view?.cars.size > 1 || window.__view?.cars.size === 1, null, { timeout: 20000 }); await g.waitForTimeout(800);
  await touch("touchStart", { ...G, id: 9 }); await p.waitForTimeout(1500); ok(mode + " drives after refresh", (await inp())?.[1] === 1, String(await inp()));
  await c.close(); await g.close();
}
await b.close(); console.log(bad ? `${bad} FAILED` : "ALL PASS"); process.exit(bad ? 1 : 0);
