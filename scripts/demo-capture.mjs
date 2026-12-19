// Demo videosu için canlı sitenin gerçek ekran kaydı (Monad testnet).
// Edge'i görünmez açar: projeksiyon + kaydedilen telefon + 2 yardımcı telefon (her biri ayrı cüzdan).
// Tur başlatır, ajanları yürütür, tur bitince projeksiyondaki birinciyi kazanan ilan eder.
//   node scripts/demo-capture.mjs <çıktı klasörü> [tur saniyesi]
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const OUT = process.argv[2] ?? "capture";
const ROUND = Number(process.argv[3] ?? 70);
const SITE = "https://kayseri-pixel-war.vercel.app";
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const TOKEN = readFileSync(new URL("../web/.env.production.local", import.meta.url), "utf8").match(/^ADMIN_TOKEN=(.+)$/m)[1].trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const api = async (path, body) => {
  const r = await fetch(SITE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, token: TOKEN }) });
  return r.json().catch(() => ({}));
};

// ------------------------------------------------------------ Edge + CDP
const profile = join(tmpdir(), "pw-demo-edge-" + Date.now());
const edge = spawn(EDGE, ["--headless=new", "--remote-debugging-port=9333", `--user-data-dir=${profile}`, "--no-first-run", "--mute-audio", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
let ver;
for (let i = 0; i < 40 && !ver; i++) { await sleep(250); ver = await fetch("http://127.0.0.1:9333/json/version").then((r) => r.json()).catch(() => null); }
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const waiting = new Map(), handlers = new Map();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) { const [ok, bad] = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? bad(new Error(msg.error.message)) : ok(msg.result); }
  else if (msg.method) handlers.get(msg.sessionId + msg.method)?.(msg.params);
});
const send = (method, params = {}, sessionId) => new Promise((ok, bad) => { const i = ++id; waiting.set(i, [ok, bad]); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });

async function openTab(w, h, mobile, scale) {
  const { browserContextId } = await send("Target.createBrowserContext", { disposeOnDetach: true });
  const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId, width: w, height: h });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const s = (m, p) => send(m, p, sessionId);
  await s("Page.enable"); await s("Runtime.enable");
  await s("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile });
  if (mobile) await s("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" });
  const tab = {
    s, sessionId,
    go: (url) => s("Page.navigate", { url }),
    eval: async (expr) => (await s("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value,
    click: async (x, y) => {
      await s("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await s("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await sleep(60);
      await s("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    },
    /** metni içeren ilk görünür düğmeye/öğeye tıkla */
    clickText: async (selector, text) => {
      const p = await tab.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.innerText.includes(${JSON.stringify(text)}) && e.getBoundingClientRect().width); if (!e) return null; const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
      if (!p) return false;
      await tab.click(p[0], p[1]);
      return true;
    },
    has: (text) => tab.eval(`document.body.innerText.includes(${JSON.stringify(text)})`),
  };
  return tab;
}

function record(tab, dir, maxW, maxH) {
  mkdirSync(dir, { recursive: true });
  const frames = [];
  handlers.set(tab.sessionId + "Page.screencastFrame", (p) => {
    const t = Date.now();
    const f = join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
    writeFileSync(f, Buffer.from(p.data, "base64"));
    frames.push({ f, t });
    void tab.s("Page.screencastFrameAck", { sessionId: p.sessionId });
  });
  void tab.s("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: maxW, maxHeight: maxH, everyNthFrame: 1 });
  return {
    stop: async () => {
      await tab.s("Page.stopScreencast");
      // ffmpeg concat listesi: her kare bir sonrakine kadar ekranda kalır
      const lines = [];
      frames.forEach((fr, i) => {
        const next = frames[i + 1]?.t ?? fr.t + 100;
        lines.push(`file '${fr.f.replace(/\\/g, "/")}'`, `duration ${((next - fr.t) / 1000).toFixed(3)}`);
      });
      lines.push(`file '${frames.at(-1).f.replace(/\\/g, "/")}'`);
      writeFileSync(join(dir, "list.txt"), lines.join("\n"));
      return { count: frames.length, start: frames[0]?.t };
    },
  };
}

// ------------------------------------------------------------ oyuncu davranışı
async function playPhone(tab, team, spawnAt, until, label) {
  await tab.clickText("button", team);
  log(label, "takıma katıldı:", team);
  for (let i = 0; i < 40 && (await tab.has("Gas geliyor")); i++) await sleep(500);
  await sleep(800);
  for (let i = 0; i < 6; i++) {
    const [x, y] = spawnAt[i % spawnAt.length];
    await tab.click(x, y);
    await sleep(3500);
    if (!(await tab.eval(`!!document.querySelector('.spawn-tip')`))) break;
  }
  log(label, "doğdu");
  while (Date.now() < until) {
    await tab.clickText("button.expand", "Yayıl");
    await sleep(2600 + Math.random() * 1200);
  }
}

try {
  const out = OUT;
  rmSync(out, { recursive: true, force: true });
  const proj = await openTab(1280, 720, false, 1.5);
  const phone = await openTab(390, 844, true, 2);
  const helpers = [await openTab(390, 844, true, 1), await openTab(390, 844, true, 1)];
  await proj.go(`${SITE}/#/screen`);
  for (const t of [phone, ...helpers]) await t.go(`${SITE}/#/`);
  await sleep(6000);

  const recP = record(proj, join(out, "proj"), 1920, 1080);
  const recM = record(phone, join(out, "phone"), 780, 1688);
  const startAt = Date.now();
  log("kayıt başladı");
  await sleep(2500);
  log("tur:", (await api("/api/round", { duration: ROUND })).ok);
  const roundEnd = Date.now() + ROUND * 1000;
  await sleep(2000);

  // ajanlar: 6 sn'de bir adım
  const ticker = setInterval(() => { if (Date.now() < roundEnd - 1500) void api("/api/tick", {}).then((r) => log("ajan adımı", r.ok ? "ok" : r.error)); }, 6000);

  await Promise.all([
    playPhone(phone, "Mantı", [[195, 470], [170, 430], [230, 520]], roundEnd - 2000, "telefon"),
    sleep(1500).then(() => playPhone(helpers[0], "Mantı", [[150, 560], [120, 520]], roundEnd - 2000, "yardımcı1")),
    sleep(3000).then(() => playPhone(helpers[1], "Pastırma", [[240, 380], [260, 420]], roundEnd - 2000, "yardımcı2")),
  ]);
  clearInterval(ticker);
  while (Date.now() < roundEnd + 1500) await sleep(300);

  // kazanan: projeksiyondaki skor tablosunun birincisi
  const TEAMS = ["Pastırma", "Mantı", "Erciyes", "Yağlama"];
  const top = (await proj.eval(`document.querySelector('.board .board-row .br-name')?.innerText ?? ''`)) || "";
  let winner = TEAMS.indexOf(top.trim());
  if (winner < 0) winner = 1;
  log("birinci satır:", JSON.stringify(top.slice(0, 60)), "→", TEAMS[winner]);
  const roundId = await proj.eval(`(document.body.innerText.match(/TUR (\\d+)/) || [])[1]`);
  log("ilan:", JSON.stringify(await api("/api/finalize", { round: Number(roundId), winner })));
  await sleep(14000); // kazanan kartı + kupa basımı
  const p = await recP.stop(), m = await recM.stop();
  log("projeksiyon kare:", p.count, "telefon kare:", m.count, "telefon gecikmesi ms:", m.start - p.start);
  writeFileSync(join(out, "meta.json"), JSON.stringify({ projStart: p.start, phoneStart: m.start, recordStart: startAt, winner: TEAMS[winner] }));
} finally {
  edge.kill();
  ws.close();
  setTimeout(() => process.exit(0), 500);
}
