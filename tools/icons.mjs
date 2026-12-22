// App icons from the real car model -> client/public/icons. Needs the local server. node icons.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
const p = await b.newPage({ viewport: { width: 640, height: 400 } }); await p.goto("http://localhost:8788/?quality=low"); await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 60000 });
const out = await p.evaluate(async () => {
  const T = window.__THREE, src = [...window.__view.cars.values()][0], g = src.group.clone(true); g.position.set(0, 0, 0); g.rotation.set(0, 0, 0);
  g.traverse((o) => { if (o.material?.transparent) o.visible = false; });
  const r = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); r.setSize(1024, 1024, false); const s = new T.Scene(); s.add(g, new T.HemisphereLight(0xdfe8ff, 0x8a7a68, 2.4)); const l = new T.DirectionalLight(0xffe2bd, 3.4); l.position.set(4, 6, 3); s.add(l);
  const c = new T.PerspectiveCamera(30, 1, 0.1, 50); c.position.set(4.6, 2.7, 5.6); c.lookAt(0, 0.55, 0); r.render(s, c);
  const make = (size, zoom) => { const cv = document.createElement("canvas"); cv.width = cv.height = size; const x = cv.getContext("2d"), k = size / 512; x.scale(k, k);
    const sky = x.createLinearGradient(0, 0, 0, 330); sky.addColorStop(0, "#35608e"); sky.addColorStop(1, "#ffc98a"); x.fillStyle = sky; x.fillRect(0, 0, 512, 512);
    x.fillStyle = "#8d7768"; x.beginPath(); x.moveTo(0, 300); x.lineTo(90, 190); x.lineTo(170, 270); x.lineTo(290, 150); x.lineTo(400, 260); x.lineTo(470, 205); x.lineTo(512, 250); x.lineTo(512, 330); x.lineTo(0, 330); x.fill();
    x.fillStyle = "#7f8f3c"; x.fillRect(0, 300, 512, 50); x.fillStyle = "#4b4850"; x.fillRect(0, 335, 512, 177); x.fillStyle = "#efe6d6"; x.fillRect(0, 335, 512, 8);
    x.fillStyle = "rgba(0,0,0,.35)"; x.beginPath(); x.ellipse(256, 372, 190 * zoom, 34 * zoom, 0, 0, 7); x.fill();
    x.imageSmoothingQuality = "high"; const w = 560 * zoom; x.drawImage(r.domElement, 256 - w / 2, 300 - w / 2, w, w); return cv.toDataURL("image/png").split(",")[1]; };
  return { "icon-192": make(192, 0.8), "icon-512": make(512, 0.8), "maskable-512": make(512, 0.64), "apple-180": make(180, 0.8) };
});
mkdirSync("../client/public/icons", { recursive: true }); for (const [n, d] of Object.entries(out)) writeFileSync(`../client/public/icons/${n}.png`, Buffer.from(d, "base64")); await b.close(); console.log("icons written");
