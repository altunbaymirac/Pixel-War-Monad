/**
 * İlerleyen saldırılar: dokununca askerin bir payı ayrılır ve sınırdan hedefe doğru
 * küçük adımlarla (her adım ayrı bir işlem) ilerler. Aynı anda en çok 3 saldırı.
 */
import type { Engine } from "./engine";
import { CELLS, baseTeam } from "./map";
import { bordersTeam, planStep } from "./rules";

const STEP_MS = 450;
const STEP_CELLS = 8;
const MAX_ATTACKS = 3;

export interface Attack {
  id: number;
  kind: "expand" | "attack";
  only: number; // 0 = boş yerler, rakip+1 = o rakip
  target: number;
  budget: number;
  spent: number;
  busy: boolean;
  idle: number; // ilerleyemediği adım sayısı
}

export class AttackManager {
  private list: Attack[] = [];
  private seq = 0;
  private timer = 0;
  private fns = new Set<() => void>();
  version = 0;
  onError: (msg: string) => void = () => {};
  onStep: (cells: number, captures: number) => void = () => {};

  constructor(private engine: Engine) {}

  start() { if (!this.timer) this.timer = window.setInterval(() => this.tick(), STEP_MS); }
  stop() { clearInterval(this.timer); this.timer = 0; }
  subscribe(fn: () => void) { this.fns.add(fn); return () => { this.fns.delete(fn); }; }
  private emit() { this.version++; for (const f of this.fns) f(); }

  active() { return this.list; }
  reserved() { return this.list.reduce((s, a) => s + Math.max(0, a.budget - a.spent), 0); }

  /** Bekleyen saldırılara ayrılmamış asker */
  free() {
    const t = this.engine.team;
    return t === null ? 0 : Math.max(0, this.engine.store.inkNow(t).ink - this.reserved());
  }

  cancel(id: number) { this.list = this.list.filter((a) => a.id !== id); this.emit(); }

  /**
   * Dokunuş: rakip toprağına dokunduysan o rakibe saldırı (sınırın varsa),
   * boş yere ya da kendi toprağına dokunduysan o yöne yayılma.
   */
  tap(cell: number, share: number): string | null {
    const team = this.engine.team;
    if (team === null) return "Önce takım seç";
    const cells = this.engine.store.cells;
    const v = cells[cell];
    if (v && v !== team + 1) {
      if (baseTeam(cell)) return "Üsler ele geçirilemez";
      if (!bordersTeam(cells, team + 1, v)) return "Bu takımla sınırın yok: önce yayıl";
      return this.add("attack", v, cell, share);
    }
    return this.add("expand", 0, cell, share);
  }

  /** Her yöne yayıl: doğduğun yerden dışarı doğru boş yerleri al */
  expand(share: number): string | null {
    const team = this.engine.team;
    if (team === null) return "Önce takım seç";
    const sp = this.engine.store.spawnOf(this.engine.address);
    return this.add("expand", 0, sp ? sp.center : -1, share);
  }

  private add(kind: Attack["kind"], only: number, target: number, share: number): string | null {
    const budget = Math.floor((this.free() * share) / 100);
    if (budget < 1) return "Asker yok, depo doluyor…";
    const same = this.list.find((a) => a.kind === kind && a.only === only);
    if (same) { same.budget += budget; same.target = target; same.idle = 0; this.emit(); return null; }
    if (this.list.length >= MAX_ATTACKS) return "En çok 3 saldırı aynı anda";
    this.list.push({ id: ++this.seq, kind, only, target, budget, spent: 0, busy: false, idle: 0 });
    this.emit();
    return null;
  }

  private tick() {
    const team = this.engine.team;
    if (team === null) return;
    for (const a of this.list) {
      if (a.busy) continue;
      const left = a.budget - a.spent;
      const ink = Math.floor(this.engine.store.inkNow(team).ink);
      const budget = Math.min(left, ink);
      if (left < 1) { this.cancel(a.id); continue; }
      if (budget < 1) continue;
      // "her yöne": hedef yoksa doğma yerinden dışarı, en yakın boş yerler
      const target = a.target >= 0 ? a.target : (this.engine.store.spawnOf(this.engine.address)?.center ?? CELLS / 2);
      const view = this.engine.store.cells.slice();
      for (const [c, t1] of this.engine.store.pending) view[c] = t1;
      const step = planStep(view, team + 1, target, budget, a.kind === "expand" ? STEP_CELLS * 2 : STEP_CELLS, a.only);
      if (!step.length) {
        if (++a.idle > 3) this.cancel(a.id);
        continue;
      }
      a.idle = 0;
      a.busy = true;
      const cost = step.reduce((s, c) => s + (view[c] ? 2 : 1), 0);
      a.spent += cost;
      this.engine.paint(step)
        .then((r) => this.onStep(r.cells, r.captures))
        .catch((e: Error) => { this.onError(e.message); a.spent -= cost; if (/bitti|Gas|kilit|değiştiremez/.test(e.message)) this.cancel(a.id); })
        .finally(() => { a.busy = false; this.emit(); });
    }
  }
}
