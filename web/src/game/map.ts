import { BASES, BASE_R, DISTRICT_NAMES, GRID_B64, LANDMARKS, MAP_N, PLAYABLE } from "./map.gen";

export { BASES, BASE_R, DISTRICT_NAMES, LANDMARKS, PLAYABLE };
export const N = MAP_N;
export const CELLS = N * N;

/** Hücre başına ilçe kimliği (0 = harita dışı, 1..16 = DISTRICT_NAMES sırası) */
export const DISTRICT: Uint8Array = Uint8Array.from(atob(GRID_B64), (ch) => ch.charCodeAt(0));

export const xOf = (c: number) => c % N;
export const yOf = (c: number) => (c / N) | 0;
export const at = (x: number, y: number) => y * N + x;
export const playable = (c: number) => c >= 0 && c < CELLS && DISTRICT[c] !== 0;

/** Hücre bir takım üssündeyse takım+1, değilse 0 */
const BASE_OF = new Uint8Array(CELLS);
BASES.forEach((b, t) => {
  for (let dy = -BASE_R; dy <= BASE_R; dy++) for (let dx = -BASE_R; dx <= BASE_R; dx++) BASE_OF[at(xOf(b) + dx, yOf(b) + dy)] = t + 1;
});
export const baseTeam = (c: number) => BASE_OF[c];

/** 4 yönlü komşular (harita sınırları içinde) */
export function neighbors(c: number): number[] {
  const x = xOf(c), out: number[] = [];
  if (x > 0) out.push(c - 1);
  if (x < N - 1) out.push(c + 1);
  if (c >= N) out.push(c - N);
  if (c + N < CELLS) out.push(c + N);
  return out;
}

/** İlçe başına oynanabilir hücre sayısı */
export const DISTRICT_SIZE: number[] = DISTRICT_NAMES.map((_, i) => DISTRICT.reduce((s, d) => s + (d === i + 1 ? 1 : 0), 0));

/** Her ilçenin ağırlık merkezi (etiketler için) */
export const DISTRICT_CENTER: { x: number; y: number }[] = DISTRICT_NAMES.map((_, i) => {
  let sx = 0, sy = 0, n = 0;
  for (let c = 0; c < CELLS; c++) if (DISTRICT[c] === i + 1) { sx += xOf(c); sy += yOf(c); n++; }
  return { x: sx / Math.max(1, n), y: sy / Math.max(1, n) };
});

/** Haritanın kapladığı dikdörtgen (kamera sınırları için) */
export const BOUNDS = (() => {
  let x0 = N, y0 = N, x1 = 0, y1 = 0;
  for (let c = 0; c < CELLS; c++) if (DISTRICT[c]) {
    x0 = Math.min(x0, xOf(c)); x1 = Math.max(x1, xOf(c));
    y0 = Math.min(y0, yOf(c)); y1 = Math.max(y1, yOf(c));
  }
  return { x0, y0, x1: x1 + 1, y1: y1 + 1 };
})();
