/**
 * Oyun kuralları. contracts/contracts/PixelWar.sol ile birebir aynı olmalı.
 * `cells` dizisi: hücre başına sahip takım+1 (0 = boş), üsler dahil.
 */
import { BASES, BASE_R, CELLS, N, at, baseTeam, neighbors, playable, xOf, yOf } from "./map";

export const MAX_BATCH = 32;
export const SPAWN_R = 2;
export const INK_BASE = 40;
export const INK_RATE = 4;
export const COST_EMPTY = 1;
export const COST_ENEMY = 2;

/** Toprak ekonomisi: her 50 hücre depoya +1 (en çok +80), her 500 hücre dolum hızına +1 (en çok +4) */
export function inkCap(teamCells: number, team: number) {
  const capacity = INK_BASE + Math.min(80, Math.floor(teamCells / 50));
  const production = INK_RATE + Math.min(4, Math.floor(teamCells / 500));
  return { max: capacity * (team === 1 ? 135 : 100) / 100, rate: production * (team === 0 ? 120 : 100) / 100 };
}

export function seedBases(cells: Uint8Array) {
  cells.fill(0);
  BASES.forEach((b, t) => {
    for (let dy = -BASE_R; dy <= BASE_R; dy++) for (let dx = -BASE_R; dx <= BASE_R; dx++) cells[at(xOf(b) + dx, yOf(b) + dy)] = t + 1;
  });
}

export const touches = (cells: Uint8Array, c: number, t1: number) => neighbors(c).some((n) => cells[n] === t1);

/** Takım t1 bu hücreyi alabilir mi; alabiliyorsa bedeli, alamıyorsa 0 */
export const price = (owner: number) => owner === 0 ? COST_EMPTY : owner === 3 ? 2.54 : COST_ENEMY;

export function costOf(cells: Uint8Array, c: number, t1: number): number {
  if (!playable(c) || baseTeam(c)) return 0;
  const v = cells[c];
  if (v === t1 || !touches(cells, c, t1)) return 0;
  return price(v);
}

/** Kontratın yaptığı gibi sırayla uygular: kabul edilen hücreler ve kalan asker */
export function simulate(cells: Uint8Array, t1: number, list: number[], ink: number, emptyCount = 0) {
  const view = cells.slice();
  const got: number[] = [];
  for (const c of list) {
    const cost = costOf(view, c, t1);
    if (!cost || ink < cost) continue;
    ink = Math.round((ink - cost) * 100) / 100;
    if (t1 === 4 && !view[c] && ++emptyCount === 7) {
      ink += 1;
      emptyCount = 0;
    }
    view[c] = t1;
    got.push(c);
  }
  return { got, ink, emptyCount };
}

/** Doğma elması: merkezden Manhattan uzaklığı SPAWN_R'ye kadar boş, oynanabilir, üs dışı hücreler */
export function spawnCells(cells: Uint8Array, center: number): number[] {
  const out: number[] = [];
  const cx = xOf(center), cy = yOf(center);
  for (let dy = -SPAWN_R; dy <= SPAWN_R; dy++) for (let dx = -SPAWN_R; dx <= SPAWN_R; dx++) {
    if (Math.abs(dx) + Math.abs(dy) > SPAWN_R) continue;
    const x = cx + dx, y = cy + dy;
    if (x < 0 || y < 0 || x >= N || y >= N) continue;
    const c = at(x, y);
    if (playable(c) && !baseTeam(c) && cells[c] === 0) out.push(c);
  }
  return out;
}

export const canSpawn = (cells: Uint8Array, c: number) => playable(c) && !baseTeam(c) && cells[c] === 0;

/** Takımın sınır hücreleri: takıma bitişik, alınabilir hücreler */
export function frontier(cells: Uint8Array, t1: number): number[] {
  const out: number[] = [];
  for (let c = 0; c < CELLS; c++) if (cells[c] !== t1 && costOf(cells, c, t1)) out.push(c);
  return out;
}

/** Takımımın toprağı `enemy` (takım+1) takımına değiyor mu */
export function bordersTeam(cells: Uint8Array, t1: number, enemy: number): boolean {
  for (let c = 0; c < CELLS; c++) if (cells[c] === enemy && !baseTeam(c) && touches(cells, c, t1)) return true;
  return false;
}

const dist2 = (a: number, b: number) => (xOf(a) - xOf(b)) ** 2 + (yOf(a) - yOf(b)) ** 2;

/**
 * Bir saldırı adımı: sınırdan hedefe doğru en fazla `max` hücre seçer.
 * `only` verilirse sadece o değerdeki hücreler alınır (0 = boş yerler, rakip+1 = o rakip).
 * Seçilen her hücre öncekilere ya da mevcut toprağa bitişiktir, böylece kontrat sırayla kabul eder.
 */
export function planStep(cells: Uint8Array, t1: number, target: number, budget: number, max: number, only: number): number[] {
  const view = cells.slice();
  const out: number[] = [];
  const cand = new Set<number>();
  const consider = (c: number) => { if (view[c] === only && costOf(view, c, t1)) cand.add(c); };
  for (let c = 0; c < CELLS; c++) consider(c);
  while (out.length < max && cand.size) {
    let best = -1, bd = Infinity;
    for (const c of cand) { const d = dist2(c, target); if (d < bd) { bd = d; best = c; } }
    cand.delete(best);
    const cost = costOf(view, best, t1);
    if (!cost) continue;
    if (budget < cost) break;
    budget = Math.round((budget - cost) * 100) / 100;
    view[best] = t1;
    out.push(best);
    for (const n of neighbors(best)) consider(n);
  }
  return out;
}
