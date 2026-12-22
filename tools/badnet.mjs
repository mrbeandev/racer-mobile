// Two humans racing online through a TCP proxy with 90 ms each way, jitter and 400 ms stalls every 3 s.
// Reports corrections and how deep the two cars are drawn inside each other, then cuts the
// connection and checks the race resumes, finishes, and can be raced again.
import net from "node:net";
import { chromium } from "playwright-core";
const socks = new Set();
// strict FIFO: chunks keep their order and are flushed before the close is passed on
const pipe = (from, to) => {
  const q = []; let last = 0, timer = null, ended = false;
  const pump = () => {
    timer = null;
    while (q.length && q[0].at <= Date.now()) { const e = q.shift(); if (to.writable) to.write(e.d); }
    if (q.length) timer = setTimeout(pump, Math.max(1, q[0].at - Date.now()));
    else if (ended) to.end();
  };
  from.on("data", (d) => {
    const now = Date.now(), phase = now % 3000;
    last = Math.max(last, now + 90 + Math.random() * 40 + (phase < 400 ? 400 - phase : 0));
    q.push({ at: last, d });
    if (!timer) timer = setTimeout(pump, last - now);
  });
  from.on("close", () => { ended = true; if (!timer) pump(); });
  from.on("error", () => {});
};
net.createServer((c) => { const s = net.connect(8788, "127.0.0.1"); s.setNoDelay(true); c.setNoDelay(true); socks.add(c); pipe(c, s); pipe(s, c); }).listen(8790);
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, x); if (!c) bad++; };
const open = async (name, url) => {
  const page = await (await b.newContext({ viewport: { width: 400, height: 225 } })).newPage();
  page.on("pageerror", (e) => ok("no page error", false, e.message));
  await page.addInitScript((n) => { localStorage.setItem("racer-name", n); localStorage.setItem("racer-mode", "multi"); localStorage.setItem("racer-controller", "keyboard"); }, name);
  await page.goto(url);
  return page;
};
const A = await open("ALFA", "http://localhost:8790/?quality=low"); await A.click("#mnNext"); await A.waitForSelector("#mnReady");
const B = await open("BRAVO", (await A.evaluate(() => location.origin + location.pathname)) + "?quality=low"); await B.waitForSelector("#mnReady");
await A.waitForFunction(() => /BRAVO/.test(document.body.innerText)); ok("both in one lobby", true);
for (const [p, lane] of [[A, 0], [B, 0]]) await p.evaluate(async (lane) => {
  window.__ev = []; window.__deep = []; window.__near = 0; let prev = 0;
  window.__inputOverride = () => {
    const o = { steer: 0, throttle: 1, brake: 0, handbrake: false, nitro: false };
    const P = window.__predictor, p = P?.car; if (!P?.active) return o;
    const c = Math.hypot(P.corrX, P.corrZ); if (c > prev + 0.15) window.__ev.push(+c.toFixed(2)); prev = c;
    const v = window.__view, g = [...v.cars.values()].map((x) => x.group);
    if (g.length === 2) { const d = Math.hypot(g[0].position.x - g[1].position.x, g[0].position.z - g[1].position.z);
      const h = g[0].rotation.y, dx = g[1].position.x - g[0].position.x, dz = g[1].position.z - g[0].position.z, f = Math.abs(dx * Math.sin(h) + dz * Math.cos(h)), r = Math.abs(dx * Math.cos(h) - dz * Math.sin(h));
      if (f < 4.1 && r < 1.7 && Math.abs(g[1].position.y - g[0].position.y) < 1) /* not jumping over */ window.__inside = (window.__inside ?? 0) + 1; if (d < 5) window.__near++; window.__deep.push(d); }
    const pts = v.scene.getObjectByName("world").userData.points; let bi = 0, bd = 1e9;
    pts.forEach(([x, z], i) => { const d = (x - p.x) ** 2 + (z - p.z) ** 2; if (d < bd) { bd = d; bi = i; } });
    const t = pts[(bi + 7) % pts.length]; let a = Math.atan2(t[0] - p.x, t[1] - p.z) - p.heading; a = Math.atan2(Math.sin(a), Math.cos(a));
    o.steer = Math.max(-1, Math.min(1, -a * 2.5)); if (Math.abs(a) > 0.45 && p.speed > 18) { o.throttle = 0; o.brake = 0.6; } return o;
  };
}, lane);
await A.click("#mnReady"); await B.click("#mnReady");
const st = (p) => p.evaluate(() => { const r = { corrections: window.__ev.length, max: Math.max(0, ...window.__ev), nearFrames: window.__near, insideFrames: window.__inside ?? 0, closest: +Math.min(99, ...window.__deep).toFixed(2), lap: window.__predictor?.car.lap, speed: Math.round(window.__predictor?.car.speed ?? 0) }; window.__ev = []; window.__deep = []; window.__near = 0; window.__inside = 0; return r; });
await A.waitForFunction(() => window.__predictor?.active); await A.waitForTimeout(25000);
for (const [n, p] of [["A", A], ["B", B]]) { const r = await st(p); console.log("  25 s", n, JSON.stringify(r)); ok(n + " cars never drawn inside each other", r.insideFrames <= 2); }
for (const [n, p] of [["A", A], ["B", B]]) { const m = await p.evaluate(() => window.__mesh.status); ok(n + " direct link to the other player", m.open === 1, JSON.stringify(m)); }
for (const s of socks) s.destroy();
await A.waitForTimeout(6000);
for (const [n, p] of [["A", A], ["B", B]]) { const r = await st(p); console.log("  after cut", n, JSON.stringify(r)); ok(n + " racing again after the cut", r.speed > 5 && !(await p.evaluate(() => /reconnect/i.test(document.body.innerText)))); }
await A.waitForSelector("#resAgain", { timeout: 120000 }); ok("race finished", /ALFA/.test(await B.innerText("body")) && /place|DNF/i.test(await B.innerText("body")));
for (const [n, p] of [["A", A], ["B", B]]) console.log("  rest of race", n, JSON.stringify(await st(p)));
await A.click("#resAgain"); for (const p of [A, B]) await p.click("#mnReady"); await B.waitForFunction(() => window.__predictor?.car.speed > 5, null, { timeout: 20000 }).then(() => ok("rematch runs for both", true), () => ok("rematch runs for both", false));
await b.close(); process.exit(bad ? 1 : 0);
