/**
 * Canlı olaylar: her 45 saniyede bir hedef (ilçe ya da simge nokta) duyurulur, 30 saniye sürer.
 * Bitişte hedefi tutan takım bonusu alır. Takvim saat üzerinden hesaplanır, böylece
 * projeksiyon ve bütün telefonlar aynı olayı aynı anda görür. Kontrata dokunmaz.
 */
import { CELLS, DISTRICT, DISTRICT_NAMES, LANDMARKS } from "./map";

export const EVENT_PERIOD = 45_000;
export const EVENT_LEN = 30_000;

export interface LiveEvent {
  id: number; // periyot numarası
  kind: "district" | "landmark";
  target: number; // ilçe indeksi ya da simge indeksi
  title: string;
  emoji: string;
  bonus: number;
  startsAt: number;
  endsAt: number;
}

function eventAt(id: number): LiveEvent {
  // basit ve deterministik karıştırma
  const h = Math.imul(id ^ 0x9e3779b9, 2654435761) >>> 0;
  const startsAt = id * EVENT_PERIOD;
  const base = { id, startsAt, endsAt: startsAt + EVENT_LEN };
  if (h % 3 === 0) {
    const target = (h >>> 3) % LANDMARKS.length;
    const l = LANDMARKS[target];
    return { ...base, kind: "landmark", target, title: l.name, emoji: l.emoji, bonus: 120 };
  }
  const target = (h >>> 3) % DISTRICT_NAMES.length;
  return { ...base, kind: "district", target, title: DISTRICT_NAMES[target], emoji: "🚩", bonus: 150 };
}

export function activeEvent(now: number): LiveEvent | null {
  const ev = eventAt(Math.floor(now / EVENT_PERIOD));
  return now < ev.endsAt ? ev : null;
}

export function nextEvent(now: number): LiveEvent {
  return eventAt(Math.floor(now / EVENT_PERIOD) + 1);
}

/** Son biten olay (bonus dağıtımı için) */
export function lastFinished(now: number): LiveEvent {
  const ev = eventAt(Math.floor(now / EVENT_PERIOD));
  return now >= ev.endsAt ? ev : eventAt(ev.id - 1);
}

/** Hedefi şu an hangi takım tutuyor (takım indeksi ya da null) */
export function eventHolder(ev: LiveEvent, cells: Uint8Array): number | null {
  if (ev.kind === "landmark") {
    const v = cells[LANDMARKS[ev.target].cell];
    return v ? v - 1 : null;
  }
  const n = [0, 0, 0, 0];
  for (let c = 0; c < CELLS; c++) if (DISTRICT[c] === ev.target + 1 && cells[c]) n[cells[c] - 1]++;
  const best = Math.max(...n);
  if (best === 0) return null;
  const winners = n.filter((x) => x === best).length;
  return winners === 1 ? n.indexOf(best) : null;
}
