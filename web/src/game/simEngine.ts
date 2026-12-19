/**
 * Simülasyon motoru: testnet olmadan oynamak için. Monad gibi 400 ms'lik "bloklar",
 * aynı kurallar ve haritayı paylaşan botlar. Tarayıcı dışına hiçbir şey göndermez.
 */
import { CELLS, xOf, yOf } from "./map";
import { GameStore } from "./store";
import { MSG, type Engine, type EngineStatus, type PaintResult } from "./engine";
import { MAX_BATCH, canSpawn, inkCap, planStep, simulate, spawnCells } from "./rules";
import { TEAMS } from "./teams";

const BLOCK_MS = 400;
const BOT_NAMES = ["Talaslı Bot", "Develili Bot", "Hacılarlı Bot", "İncesulu Bot", "Bünyanlı Bot", "Yahyalılı Bot", "Tomarzalı Bot", "Sarızlı Bot", "Pınarbaşılı Bot", "Kocasinanlı Bot", "Melikgazili Bot", "Felahiyeli Bot"];

interface Bot { id: string; team: number; ink: number; emptyCount: number; at: number; target: number; only: number }

const rand = (n: number) => Math.floor(Math.random() * n);

export class SimEngine implements Engine {
  kind = "sim" as const;
  label = "Simülasyon · Monad tarzı 400 ms blok";
  store = new GameStore();
  address: string;
  team: number | null = null;
  name = "";
  private bots: Bot[] = [];
  private timers: number[] = [];
  private pending = 0;
  private error = "";
  private statusFns = new Set<() => void>();
  private block = 1;
  private sequence = 0;
  private record(ev: import("./store").PaintEvent, spawn = false) {
    ev.order = ++this.sequence;
    this.store.ranking.apply(ev, spawn);
    return this.store.apply(ev);
  }

  constructor(private botCount = 10) {
    let a = localStorage.getItem("pw-sim-addr");
    if (!a) { a = "0x" + Array.from({ length: 40 }, () => "0123456789abcdef"[rand(16)]).join(""); localStorage.setItem("pw-sim-addr", a); }
    this.address = a;
    this.name = localStorage.getItem("pw-name") ?? "";
    const t = localStorage.getItem("pw-sim-team");
    this.team = t === null ? null : Number(t);
  }

  async start() {
    this.store.reset(1, 0);
    if (this.name) this.store.setName(this.address, this.name);
    this.bots = Array.from({ length: this.botCount }, (_, i) => ({
      id: "0xb0" + i.toString(16).padStart(38, "0"), team: i % 4, ink: inkCap(0, i % 4).max, emptyCount: 0, at: Date.now(), target: 0, only: 0,
    }));
    this.bots.forEach((b, i) => this.store.names.set(b.id, BOT_NAMES[i % BOT_NAMES.length]));
    // botlar biraz arayla doğar, sonra sırayla oynar
    this.timers.push(window.setInterval(() => { this.block++; this.store.block = this.block; }, BLOCK_MS));
    this.timers.push(window.setInterval(() => this.botTick(), 350));
    this.timers.push(window.setInterval(() => this.store.settleEvents(), 1000));
  }

  status(): EngineStatus { return { pending: this.pending, error: this.error, needsGas: false }; }
  onStatus(fn: () => void) { this.statusFns.add(fn); return () => { this.statusFns.delete(fn); }; }
  private emitStatus() { for (const f of this.statusFns) f(); }

  async join(team: number) {
    if (this.store.lockedTeam !== null && this.store.lockedTeam !== team) throw new Error(MSG.locked);
    if (this.store.lockedTeam === null) this.store.myInk = { ink: inkCap(this.store.teamCells(team), team).max, at: Date.now() };
    this.team = team;
    localStorage.setItem("pw-sim-team", String(team));
  }

  setName(name: string) {
    this.name = name;
    localStorage.setItem("pw-name", name);
    this.store.setName(this.address, name);
  }

  private roundOver() { const e = this.store.round.endsAt; return e > 0 && Date.now() > e; }

  /** Bir "blok" bekler: gerçek zincirdeki onay süresi gibi */
  private async mine<T>(fn: () => T): Promise<T> {
    this.pending++; this.emitStatus();
    await new Promise((r) => setTimeout(r, BLOCK_MS * (0.6 + Math.random() * 0.8)));
    try { return fn(); } finally { this.pending--; this.emitStatus(); }
  }

  async spawn(center: number): Promise<PaintResult> {
    const team = this.team;
    if (team === null) throw new Error(MSG.noTeam);
    if (this.roundOver()) throw new Error(MSG.over);
    if (this.store.spawnOf(this.address)) throw new Error(MSG.spawned);
    if (!canSpawn(this.store.cells, center)) throw new Error(MSG.badSpawn);
    return this.mine(() => {
      if (!canSpawn(this.store.cells, center)) throw new Error("Burası az önce doldu, başka yer seç");
      const got = this.applySpawn(this.address, team, center, true);
      return { cells: got, captures: 0 };
    });
  }

  private applySpawn(player: string, team: number, center: number, mine = false) {
    const cells = spawnCells(this.store.cells, center);
    this.store.addSpawn({ player, team, center });
    this.record({ player, team, cells, order: this.block * 1e5, mine }, true);
    return cells.length;
  }

  async paint(list: number[]): Promise<PaintResult> {
    const team = this.team;
    if (team === null) throw new Error(MSG.noTeam);
    if (this.store.lockedTeam !== null && this.store.lockedTeam !== team) throw new Error(MSG.locked);
    if (this.roundOver()) throw new Error(MSG.over);
    const ink = this.store.inkNow(team).ink;
    const plan = simulate(this.store.cells, team + 1, list.slice(0, MAX_BATCH), ink, this.store.emptyCount);
    if (!plan.got.length) throw new Error(ink < 1 ? MSG.noInk : MSG.notAdjacent);

    for (const c of plan.got) this.store.pending.set(c, team + 1);
    this.store.emit();
    return this.mine(() => {
      // blok anında yeniden doğrula (arada botlar oynamış olabilir)
      const available = this.store.inkNow(team).ink;
      const now = simulate(this.store.cells, team + 1, plan.got, available, this.store.emptyCount);
      this.store.emptyCount = now.emptyCount;
      this.store.spendInk(team, available - now.ink);
      for (const c of plan.got) this.store.pending.delete(c);
      const caps = this.record({ player: this.address, team, cells: now.got, order: this.block * 1e5 + 1, mine: true });
      return { cells: now.got.length, captures: caps };
    });
  }

  async ping(cell: number, kind: number) {
    if (this.team === null) return;
    this.store.addPing({ id: `${Date.now()}-${cell}`, player: this.address, team: this.team, cell, kind, at: Date.now() });
  }

  async deployAgent() { throw new Error("Ajanlar sadece Monad modunda çalışır"); }
  async createAgent() { throw new Error("Ajanlar sadece Monad modunda çalışır"); }
  async tickAgents() {}

  async finalize(winner: number) {
    if (this.store.final) return;
    this.store.final = { round: this.store.round.id, team: winner, cells: this.store.scores()[winner].cells };
    this.store.emit();
  }

  async newRound(seconds: number) {
    this.store.reset(this.store.round.id + 1, seconds ? Date.now() + seconds * 1000 : 0);
    if (this.name) this.store.setName(this.address, this.name);
    for (const b of this.bots) { b.ink = inkCap(0, b.team).max; b.emptyCount = 0; b.at = Date.now(); }
  }

  // ------------------------------------------------------------ botlar

  private botTick() {
    if (this.roundOver() || !this.bots.length) return;
    const b = this.bots[rand(this.bots.length)];
    const cells = this.store.cells;
    if (!this.store.spawnOf(b.id)) {
      // boş ve etrafı geniş bir yere doğ
      for (let i = 0; i < 60; i++) {
        const c = rand(CELLS);
        if (canSpawn(cells, c) && spawnCells(cells, c).length === 13 && this.roomy(c)) { this.applySpawn(b.id, b.team, c); return; }
      }
      return;
    }
    const t1 = b.team + 1;
    const cap = inkCap(this.store.teamCells(b.team), b.team);
    b.ink = Math.min(cap.max, b.ink + ((Date.now() - b.at) / 1000) * cap.rate * 0.7);
    b.at = Date.now();
    if (b.ink < 8) return;
    // ara sıra yeni hedef: çoğunlukla boş yerlere yayıl, bazen rakibe saldır
    if (!b.target || Math.random() < 0.15) {
      const sp = this.store.spawnOf(b.id)!;
      const enemy = Math.random() < 0.35 ? TEAMS[(b.team + 1 + rand(3)) % 4].id + 1 : 0;
      b.only = enemy;
      // boş yerlerde doğma yerinin etrafında halka gibi büyür, ara sıra bir yöne uzanır
      b.target = enemy ? this.someCell(enemy) ?? sp.center : Math.random() < 0.7 ? sp.center : this.near(sp.center, 20);
    }
    const step = planStep(cells, t1, b.target, Math.floor(b.ink * 0.6), 8, b.only);
    if (!step.length) { b.target = 0; return; }
    const plan = simulate(cells, t1, step, b.ink, b.emptyCount);
    b.emptyCount = plan.emptyCount;
    b.ink = plan.ink;
    this.record({ player: b.id, team: b.team, cells: plan.got, order: this.block * 1e5 + 2 + rand(1000) });
  }

  private roomy(c: number) {
    return [...this.store.spawns.values()].every((s) => Math.abs(xOf(s.center) - xOf(c)) + Math.abs(yOf(s.center) - yOf(c)) > 14);
  }
  private near(c: number, r: number) {
    const x = Math.max(0, Math.min(127, xOf(c) + rand(2 * r) - r)), y = Math.max(0, Math.min(127, yOf(c) + rand(2 * r) - r));
    return y * 128 + x;
  }
  private someCell(v: number) {
    for (let i = 0; i < 200; i++) { const c = rand(CELLS); if (this.store.cells[c] === v) return c; }
    return null;
  }
}
