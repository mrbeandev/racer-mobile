// Lobby + waiting room end to end: car arrows, create, join by code / link / scanned QR (fake camera),
// six players ready up, race, back to the waiting room, leave. node lobbytest.mjs [baseUrl]
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
const QRCode = createRequire(import.meta.url)("../node_modules/qrcode");
const base = process.argv[2] ?? "http://localhost:8788";
const exe = "/opt/google/chrome/chrome";
let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, x); if (!c) bad++; };
const b = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
async function open(br, name, w, h, url = base + "/", touch = false) {
  const c = await br.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, permissions: ["camera"] });
  const p = await c.newPage(); p.on("pageerror", (e) => ok(name + " no page error", false, e.message));
  await p.addInitScript((n) => { if (n && !localStorage.getItem("racer-name")) localStorage.setItem("racer-name", n); localStorage.setItem("racer-quality", "low"); if (!localStorage.getItem("racer-mode")) localStorage.setItem("racer-mode", "multi"); }, name);
  // extra players draw 4 frames a second: six software-rendered games would starve this machine
  if (!["ALFA", "BRAVO"].includes(name)) await p.addInitScript(() => { window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 250); });
  await p.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true })); await p.goto(url); return p;
}
const see = (p, re, ms = 10000) => p.waitForFunction((s) => new RegExp(s, "i").test(document.body.innerText), re, { timeout: ms }).then(() => true, () => false);
const fits = (p, sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent).filter((e) => { const r = e.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1; }).map((e) => e.id || e.className).join(" "), sel);
const loaded = (p) => p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 90000 });

// lobby: arrows left and right of the 3D car, on every screen size
const A = await open(b, "ALFA", 1280, 720); await loaded(A); await A.waitForTimeout(1500); await A.screenshot({ path: "cap/l-lobby.png" });
const first = await A.innerText("#mnCar b"); await A.click("#mnCarNext"); const second = await A.innerText("#mnCar b"); await A.click("#mnCarPrev"); await A.click("#mnCarPrev"); const last = await A.innerText("#mnCar b");
ok("arrows change the car", new Set([first, second, last]).size === 3, [first, second, last].join(" > ")); await A.click("#mnCarNext");
ok("lobby offers create, code and scan", await see(A, "Create room") && await A.isVisible("#mnCode") && await A.isVisible("#mnScan"));
await A.click("#mnNext"); await A.waitForSelector(".rcode"); const code = await A.innerText(".rcode");
ok("creator lands in the waiting room", /^[A-Z0-9]{5}$/.test(code), code); await A.click("#mnReady"); ok("one player can't start alone", await see(A, "Waiting for friends")); await A.click("#mnReady");

// scan the QR that the waiting room really shows, through a fake camera
const qr = await A.evaluate(() => document.querySelector("#mnRoomQr").toDataURL("image/png").split(",")[1]);
const { writeFileSync } = await import("node:fs"); writeFileSync("cap/qr.png", Buffer.from(qr, "base64"));
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-loop", "1", "-i", "cap/qr.png", "-vf", "scale=300:300,pad=640:480:170:90:gray,rotate=0.12:fillcolor=gray,format=yuvj420p", "-t", "2", "-r", "10", "cap/qr.mjpeg"]);
const cam = await chromium.launch({ executablePath: exe, args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${process.cwd()}/cap/qr.mjpeg`] });
const B = await open(cam, "BRAVO", 844, 390, base + "/", true); await loaded(B); await B.waitForTimeout(800); await B.screenshot({ path: "cap/l-lobby-phone.png" });
ok("phone lobby fits", !(await fits(B, "#mnNext,#mnScan,#mnCarPrev,#mnCarNext,#mnCar b,#mnModes .card")), await fits(B, "#mnNext,#mnScan,#mnCarPrev,#mnCarNext,#mnCar b,#mnModes .card"));
await B.click("#mnScan"); const scanned = await B.waitForSelector(".rcode", { timeout: 15000 }).then(() => B.innerText(".rcode"), () => null);
ok("scanning the QR joins the room", scanned === code, String(scanned)); ok("camera released", !(await B.$(".mnscan")));
// typed code (lower case), invite link with and without a saved name, wrong code
const C = await open(b, "CHARLIE", 480, 300); await C.fill("#mnCode", code.toLowerCase()); ok("button names the room", await see(C, "Join room " + code)); await C.click("#mnNext"); ok("typed code joins", (await C.waitForSelector(".rcode").then(() => C.innerText(".rcode"))) === code);
const D = await open(b, "DELTA", 480, 300, `${base}/room/${code}`); ok("invite link joins", await D.waitForSelector(".rcode", { timeout: 30000 }).then(() => true, () => false));
const E = await open(b, "", 480, 300, `${base}/room/${code}`); await E.fill("#mnName", "ECHO"); await E.click("#mnNext"); ok("invite link asks a new player for a name first", await E.waitForSelector(".rcode", { timeout: 15000 }).then(() => true, () => false));
const F = await open(b, "FOX", 480, 300); await F.fill("#mnCode", "ZZZZZ"); await F.click("#mnNext"); ok("wrong code explained", await see(F, "not found")); await F.fill("#mnCode", code); await F.click("#mnNext"); await F.waitForSelector(".rcode");
const G = await open(b, "GOLF", 480, 300, `${base}/room/${code}`); ok("seventh player refused", await see(G, "full", 40000), (await G.innerText("#mnErr").catch(() => ""))); await G.close();
const all = { A, B, C, D, E, F };
ok("everybody sees all six names", (await Promise.all(Object.values(all).map((p) => see(p, "ALFA[^]*BRAVO[^]*CHARLIE[^]*DELTA[^]*ECHO[^]*FOX")))).every(Boolean));
// car change is seen by the others
const was = await A.evaluate(() => document.querySelectorAll(".slot small")[1].textContent); await B.click('.slot.me [data-d="1"]'); await A.waitForTimeout(700);
const now = await A.evaluate(() => document.querySelectorAll(".slot small")[1].textContent); ok("others see my new car", was !== now, `${was} > ${now}`);
ok("car pictures shown", (await A.locator(".slot img").count()) === 6);
await C.click("#mnReady"); await A.waitForTimeout(700);
await A.screenshot({ path: "cap/l-wait.png" }); await B.screenshot({ path: "cap/l-wait-phone.png" });
for (const [w, h] of [[667, 375], [932, 430], [844, 390]]) { await B.setViewportSize({ width: w, height: h }); await B.waitForTimeout(200); const o = await fits(B, "#mnReady,.rcode,#mnRoomQr,.slot,#mnInvite,#mnCtl button"); ok(`waiting room fits ${w}x${h}`, !o, o); }
// drop while waiting: ready is taken back, seat kept
await C.reload(); ok("refresh keeps the seat", await see(C, "CHARLIE \\(you\\)", 15000) && (await A.locator(".slot:not(.open)").count()) === 6);
for (const p of [A, B, C, D, E]) await p.click("#mnReady"); await A.waitForTimeout(800); ok("race waits for the last player", await see(A, "5 of 6 ready"));
await F.click("#mnReady"); ok("all ready: race starts for everyone", (await Promise.all(Object.values(all).map((p) => p.waitForFunction(() => window.__predictor?.active, null, { timeout: 40000 }).then(() => true, () => false)))).every(Boolean));
for (const p of [C, D, E, F]) { await p.keyboard.press("Escape"); await p.click("#hudLeave"); } await A.waitForTimeout(1500);
ok("leaving frees the seat at once", (await A.evaluate(() => window.__view.cars.size)) === 2, String(await A.evaluate(() => window.__view.cars.size)));
const pilot = () => { window.__inputOverride = () => { const o = { steer: 0, throttle: 1, brake: 0, handbrake: false, nitro: false }; const P = window.__predictor, p = P?.car; if (!P?.active) return o; const pts = window.__view.scene.getObjectByName("world").userData.points; let bi = 0, bd = 1e9; pts.forEach(([x, z], i) => { const d = (x - p.x) ** 2 + (z - p.z) ** 2; if (d < bd) { bd = d; bi = i; } }); const t = pts[(bi + 7) % pts.length]; let a = Math.atan2(t[0] - p.x, t[1] - p.z) - p.heading; a = Math.atan2(Math.sin(a), Math.cos(a)); o.steer = Math.max(-1, Math.min(1, -a * 2.5)); if (Math.abs(a) > 0.45 && p.speed > 18) { o.throttle = 0; o.brake = 0.6; } return o; }; };
await A.evaluate(pilot); await B.evaluate(pilot);
await A.waitForSelector("#resAgain", { timeout: 280000 }); ok("race finished", true); await A.click("#resAgain");
ok("both back in the waiting room, not ready", await see(B, "0 of 2 ready") && await see(A, "0 of 2 ready")); ok("HUD cleared", !(await see(A, "CHECKPOINT", 300)));
await A.click("#mnReady"); await B.click("#mnReady"); ok("second race runs", await B.waitForFunction(() => window.__predictor?.car.speed > 5, null, { timeout: 25000 }).then(() => true, () => false));
await b.close(); await cam.close(); console.log(bad ? `${bad} FAILED` : "ALL PASS"); process.exit(bad ? 1 : 0);
