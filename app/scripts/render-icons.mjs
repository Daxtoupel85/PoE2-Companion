// Renders the icon SVGs to PNG inside the dev app's WebView (CDP, port 9333), then builds icon.ico from per-size PNGs.
// Usage: node render-icons.mjs <icons dir>
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
const svg = (f) => fs.readFileSync(path.join(dir, f), "utf8");
// Which drawing each size uses (the board's simplified drawings for the small sizes)
const pick = (n) => (n <= 20 ? "logo-16.svg" : n <= 40 ? "logo-32.svg" : n <= 90 ? "logo-64.svg" : n <= 160 ? "logo-128.svg" : "logo.svg");
const outputs = {
  "32x32.png": 32,
  "64x64.png": 64,
  "128x128.png": 128,
  "128x128@2x.png": 256,
  "icon.png": 512,
  "app-icon.png": 1024,
  "Square30x30Logo.png": 30,
  "Square44x44Logo.png": 44,
  "Square71x71Logo.png": 71,
  "Square89x89Logo.png": 89,
  "Square107x107Logo.png": 107,
  "Square142x142Logo.png": 142,
  "Square150x150Logo.png": 150,
  "Square284x284Logo.png": 284,
  "Square310x310Logo.png": 310,
  "StoreLogo.png": 50,
};
const icoSizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const jobs = [...Object.entries(outputs).map(([f, n]) => ({ f, n })), ...icoSizes.map((n) => ({ f: `ico-${n}`, n }))].map((j) => ({ ...j, svg: svg(pick(j.n)) }));

const targets = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = targets.find((t) => t.type === "page" && t.url.includes("localhost:1420"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
const expr = `(async () => {
  const jobs = ${JSON.stringify(jobs)};
  const out = {};
  for (const j of jobs) {
    const url = URL.createObjectURL(new Blob([j.svg], { type: "image/svg+xml" }));
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement("canvas");
    c.width = c.height = j.n;
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, j.n, j.n);
    out[j.f] = c.toDataURL("image/png").split(",")[1];
    URL.revokeObjectURL(url);
  }
  return JSON.stringify(out);
})()`;
const res = await new Promise((resolve) => {
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id === 1) resolve(m);
  });
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true } }));
});
ws.close();
if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails));
const pngs = JSON.parse(res.result.result.value);
for (const f of Object.keys(outputs)) fs.writeFileSync(path.join(dir, f), Buffer.from(pngs[f], "base64"));

// icon.ico: one PNG entry per size (Windows Vista+ reads PNG entries)
const entries = icoSizes.map((n) => ({ n, data: Buffer.from(pngs[`ico-${n}`], "base64") }));
const head = Buffer.alloc(6 + 16 * entries.length);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(entries.length, 4);
let offset = head.length;
entries.forEach((e, i) => {
  const o = 6 + 16 * i;
  head.writeUInt8(e.n >= 256 ? 0 : e.n, o);
  head.writeUInt8(e.n >= 256 ? 0 : e.n, o + 1);
  head.writeUInt8(0, o + 2);
  head.writeUInt8(0, o + 3);
  head.writeUInt16LE(1, o + 4);
  head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(e.data.length, o + 8);
  head.writeUInt32LE(offset, o + 12);
  offset += e.data.length;
});
fs.writeFileSync(path.join(dir, "icon.ico"), Buffer.concat([head, ...entries.map((e) => e.data)]));
console.log("wrote", Object.keys(outputs).length, "PNGs and icon.ico with", entries.length, "sizes");
