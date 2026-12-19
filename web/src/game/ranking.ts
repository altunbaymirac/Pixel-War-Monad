import { CELLS, DISTRICT, DISTRICT_NAMES, DISTRICT_SIZE } from "./map";
import type { PaintEvent } from "./store";

export function districtOwner(counts: number[], d: number) {
  const best = Math.max(...counts);
  return best * 4 >= DISTRICT_SIZE[d] && counts.indexOf(best) === counts.lastIndexOf(best)
    ? counts.indexOf(best) : -1;
}

// Replay confirmed moves in log order, independent of the map snapshot and optimistic UI.
export class Ranking {
  private cells = new Uint8Array(CELLS);
  private counts = DISTRICT_NAMES.map(() => [0, 0, 0, 0]);
  private lastOrder = -1;
  rows = new Map<string, { address: string; team: number; points: number }>();
  notice?: { address: string; district: string; time: number };

  apply({ player, team, cells, order }: PaintEvent, spawn = false, history = false) {
    if (order <= this.lastOrder) return;
    this.lastOrder = order;
    const address = player.toLowerCase();
    const row = this.rows.get(address) ?? { address, team, points: 0 };
    this.rows.set(address, row);
    const before = new Map<number, number>();
    for (const c of cells) {
      const d = DISTRICT[c] - 1;
      const counts = this.counts[d];
      const prev = this.cells[c];
      if (!counts || prev === team + 1) continue;
      if (!before.has(d)) before.set(d, districtOwner(counts, d));
      if (prev) counts[prev - 1]--;
      counts[team]++;
      this.cells[c] = team + 1;
      if (!spawn) row.points += prev ? 2 : 1;
    }
    if (spawn) return;
    for (const [d, old] of before) {
      if (old !== team && districtOwner(this.counts[d], d) === team) {
        row.points += 10;
        if (!history) this.notice = { address, district: DISTRICT_NAMES[d], time: Date.now() };
      }
    }
  }
}
