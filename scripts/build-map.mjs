// Kayseri ilçe poligonlarını (OpenStreetMap, ODbL) 128×128 piksel ızgaraya döker.
//   node scripts/build-map.mjs
// Üretir: web/src/game/map.gen.ts (istemci) ve contracts/map.json (kontrat kurulumu)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const N = 128;
const PAD = 2;
const root = new URL("../", import.meta.url);
const geo = JSON.parse(readFileSync(new URL("data/kayseri-districts.geojson", root), "utf8"));

// İlçe sırası sabit: kimlik = sıra + 1 (0 = harita dışı)
const NAMES = [
  "Kocasinan", "Melikgazi", "Talas", "Hacılar", "İncesu", "Develi", "Yahyalı", "Yeşilhisar",
  "Tomarza", "Bünyan", "Sarıoğlan", "Akkışla", "Felahiye", "Özvatan", "Pınarbaşı", "Sarız",
];

const rings = []; // { id, pts: [[x,y]...], box }
for (const [i, name] of NAMES.entries()) {
  const f = geo.features.find((g) => g.properties.name === name);
  if (!f) throw new Error(`geojson içinde yok: ${name}`);
  const polys = f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates];
  for (const poly of polys) for (const ring of poly) rings.push({ id: i + 1, pts: ring });
}

// Eşit-açılı izdüşüm: boylam cos(enlem) ile kısalır, kuzey yukarı
let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
for (const r of rings) for (const [x, y] of r.pts) {
  lo = [Math.min(lo[0], x), Math.min(lo[1], y)];
  hi = [Math.max(hi[0], x), Math.max(hi[1], y)];
}
const kx = Math.cos((((lo[1] + hi[1]) / 2) * Math.PI) / 180);
const scale = (N - 2 * PAD) / Math.max((hi[0] - lo[0]) * kx, hi[1] - lo[1]);
const offX = (N - (hi[0] - lo[0]) * kx * scale) / 2;
const offY = (N - (hi[1] - lo[1]) * scale) / 2;
const toGrid = ([lon, lat]) => [offX + (lon - lo[0]) * kx * scale, offY + (hi[1] - lat) * scale];

for (const r of rings) {
  r.pts = r.pts.map(toGrid);
  const xs = r.pts.map((p) => p[0]), ys = r.pts.map((p) => p[1]);
  r.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// Işın atma: bir ilçenin dış halkalarında tek sayıda kesişim = içeride
function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const grid = new Uint8Array(N * N);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const px = x + 0.5, py = y + 0.5;
  const hits = new Map();
  for (const r of rings) {
    const [a, b, c, d] = r.box;
    if (px < a || px > c || py < b || py > d) continue;
    if (inside(r.pts, px, py)) hits.set(r.id, (hits.get(r.id) ?? 0) + 1);
  }
  for (const [id, n] of hits) if (n % 2 === 1) { grid[y * N + x] = id; break; }
}

// Tek başına kalan adacıkları at: 4 yönde komşusu olmayan hücre oynanamaz
for (let i = 0; i < N * N; i++) {
  if (!grid[i]) continue;
  const x = i % N, y = (i / N) | 0;
  const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
    const nx = x + dx, ny = y + dy;
    return nx >= 0 && ny >= 0 && nx < N && ny < N && grid[ny * N + nx];
  });
  if (!nb) grid[i] = 0;
}
const playable = grid.reduce((s, v) => s + (v ? 1 : 0), 0);

// Simge noktalar (yaklaşık koordinatlar), en yakın oynanabilir hücreye oturtulur
const nearest = (gx, gy) => {
  let best = -1, bd = Infinity;
  for (let i = 0; i < N * N; i++) {
    if (!grid[i]) continue;
    const d = ((i % N) - gx) ** 2 + (((i / N) | 0) - gy) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
};
const LANDMARKS = [
  { name: "Erciyes Dağı", emoji: "🏔️", bonus: 50, at: [35.447, 38.531] },
  { name: "Kayseri Kalesi", emoji: "🏰", bonus: 30, at: [35.488, 38.721] },
  { name: "Sultan Sazlığı", emoji: "🦩", bonus: 25, at: [35.26, 38.33] },
  { name: "Kapuzbaşı Şelaleleri", emoji: "💧", bonus: 25, at: [35.86, 37.97] },
  { name: "Soğanlı Vadisi", emoji: "⛰️", bonus: 20, at: [34.98, 38.36] },
].map((l) => {
  const [gx, gy] = toGrid(l.at);
  return { name: l.name, emoji: l.emoji, bonus: l.bonus, cell: nearest(Math.floor(gx), Math.floor(gy)) };
});

// Takım üsleri: dört yönün kenarına yakın, 5×5'i tamamen oynanabilir hücreler
const R = 2;
const fits = (c) => {
  const x = c % N, y = (c / N) | 0;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= N || ny >= N || !grid[ny * N + nx]) return false;
  }
  return true;
};
// [hedef x, hedef y]: kuzey, batı, güney, doğu
const BASE_AIM = [[64, 0], [0, 64], [64, 127], [127, 64]];
const bases = BASE_AIM.map(([ax, ay]) => {
  let best = -1, bd = Infinity;
  for (let i = 0; i < N * N; i++) {
    if (!fits(i)) continue;
    const x = i % N, y = (i / N) | 0;
    // kenara yakınlık önemli, ortadan sapma daha az önemli
    const d = ax === 64 ? Math.abs(y - ay) * 3 + Math.abs(x - ax) : Math.abs(x - ax) * 3 + Math.abs(y - ay);
    if (d < bd) { bd = d; best = i; }
  }
  if (best < 0) throw new Error("üs yeri bulunamadı");
  return best;
});

// Kontrat için oynanabilirlik maskesi: 64 × uint256, bit i = hücre i
const words = Array.from({ length: (N * N) / 256 }, () => 0n);
for (let i = 0; i < N * N; i++) if (grid[i]) words[i >> 8] |= 1n << BigInt(i & 255);

const b64 = Buffer.from(grid).toString("base64");
const ts = `// OTOMATİK ÜRETİLDİ: node scripts/build-map.mjs (elle düzenleme)
// Kaynak: OpenStreetMap katkıcıları, ODbL
export const MAP_N = ${N};
export const BASE_R = ${R};
export const DISTRICT_NAMES = ${JSON.stringify(NAMES)} as const;
export const GRID_B64 = "${b64}";
export const PLAYABLE = ${playable};
export const BASES = ${JSON.stringify(bases)} as const;
export const LANDMARKS = ${JSON.stringify(LANDMARKS, null, 2)} as const;
`;
mkdirSync(new URL("web/src/game/", root), { recursive: true });
mkdirSync(new URL("contracts/", root), { recursive: true });
writeFileSync(new URL("web/src/game/map.gen.ts", root), ts);
writeFileSync(new URL("contracts/map.json", root), JSON.stringify({ mask: words.map((w) => "0x" + w.toString(16)), bases }, null, 2));

// Konsola küçük bir önizleme
let art = "";
for (let y = 0; y < N; y += 4) {
  for (let x = 0; x < N; x += 2) art += grid[y * N + x] ? "#" : ".";
  art += "\n";
}
console.log(art);
console.log(`oynanabilir hücre: ${playable}, üsler: ${bases.join(", ")}, simgeler: ${LANDMARKS.map((l) => l.cell).join(", ")}`);
