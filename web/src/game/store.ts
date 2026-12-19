/**
 * Oyunun istemci tarafı durumu: harita, oyuncular, akış, istatistikler.
 * Motorlar (simülasyon ya da zincir) olayları buraya uygular; arayüz buradan okur.
 */
import { Ranking, districtOwner } from "./ranking";
import { BASES, CELLS, DISTRICT, DISTRICT_NAMES, LANDMARKS, baseTeam } from "./map";
import { INK_BASE, inkCap, seedBases } from "./rules";
import { activeEvent, eventHolder, lastFinished } from "./events";

export interface PaintEvent {
  player: string;
  team: number;
  cells: number[];
  /** sıralama anahtarı (blok * 1e5 + log sırası): olaylar farklı sırayla gelse de herkes aynı haritayı görür */
  order: number;
  mine?: boolean;
}

export interface FeedItem { id: number; player: string; team: number; cells: number; captures: number; at: number }
export interface Spawn { player: string; team: number; center: number }
export interface Ping { id: string; player: string; team: number; cell: number; kind: number; at: number }
export interface AgentInfo { id: number; address: string; name: string; team: number; strategy: string; owner: string }
export interface TeamScore { team: number; cells: number; districts: number[]; landmarks: number[]; bonus: number; score: number }

const DISTRICT_BONUS = 40;

export class GameStore {
  ranking = new Ranking();
  emptyCount = 0;
  cells = new Uint8Array(CELLS);
  private stamps = new Float64Array(CELLS);
  version = 0;
  round = { id: 1, endsAt: 0 };
  block = 0;
  spawns = new Map<string, Spawn>();
  names = new Map<string, string>();
  feed: FeedItem[] = [];
  pings: Ping[] = [];
  flashes = new Map<number, number>();
  /** olay bonusları (bu tur): takım -> puan */
  eventBonus = [0, 0, 0, 0];
  private paidEvents = new Set<number>();
  /** tur sonu ilanı (zincirde): kazanan takım */
  final: { round: number; team: number; cells: number; prize?: number } | null = null;
  /** giriş ücreti ve bu turun ödül havuzu (MON) */
  entryFee = 0;
  pot = 0;
  /** benim kupa NFT'm */
  trophy: { round: number; id?: number; state: "minting" | "done" | "error" } | null = null;
  /** zincirdeki ajanlar (strateji kontratları) */
  agents: AgentInfo[] = [];
  /** bu turda oyuncu/ajan başına alınan hücre */
  painted = new Map<string, number>();
  /** bu turda kilitlendiğim takım */
  lockedTeam: number | null = null;
  /** benim askerim: son bilinen değer ve zamanı */
  myInk = { ink: INK_BASE, at: Date.now() };
  /** onay bekleyen hücrelerim: hücre -> takım+1 */
  pending = new Map<number, number>();
  stats = { tx: 0, cells: 0, players: new Set<string>(), myCells: 0, myCaptures: 0 };
  private txTimes: number[] = [];
  private listeners = new Set<() => void>();
  private feedId = 0;

  constructor() { seedBases(this.cells); }

  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  emit() { this.version++; for (const fn of this.listeners) fn(); }

  agentOf(addr: string) { const a = addr.toLowerCase(); return this.agents.find((x) => x.address.toLowerCase() === a); }
  nameOf(addr: string) { return this.names.get(addr.toLowerCase()) ?? `${addr.slice(0, 6)}…${addr.slice(-4)}`; }
  setName(addr: string, name: string) { this.names.set(addr.toLowerCase(), name); this.emit(); }
  spawnOf(addr: string) { return this.spawns.get(addr.toLowerCase()); }

  addSpawn(s: Spawn) {
    this.spawns.set(s.player.toLowerCase(), s);
    this.stats.players.add(s.player.toLowerCase());
    this.emit();
  }

  /** Takım başına hücre sayısı (üsler hariç): asker ekonomisi bunu kullanır */
  teamCells(team: number) {
    let n = 0;
    for (let c = 0; c < CELLS; c++) if (this.cells[c] === team + 1 && !baseTeam(c)) n++;
    return n;
  }

  /** Benim şu anki askerim (zincirdekiyle aynı formül, istemcide tahmin) */
  inkNow(team: number) {
    const cap = inkCap(this.teamCells(team), team);
    const ink = Math.min(cap.max, this.myInk.ink + ((Date.now() - this.myInk.at) / 1000) * cap.rate);
    return { ink, ...cap };
  }
  spendInk(team: number, n: number) {
    const { ink } = this.inkNow(team);
    this.myInk = { ink: Math.max(0, ink - n), at: Date.now() };
  }

  /** Onaylanan boyamayı uygular; ele geçirilen hücre sayısını döner */
  apply(ev: PaintEvent): number {
    let caps = 0, n = 0;
    const t1 = ev.team + 1;
    for (const c of ev.cells) {
      if (ev.order < this.stamps[c]) continue;
      this.stamps[c] = ev.order;
      const prev = this.cells[c];
      if (prev && prev !== t1) caps++;
      this.cells[c] = t1;
      this.flashes.set(c, Date.now());
      this.pending.delete(c);
      n++;
    }
    if (ev.mine) {
      this.lockedTeam = ev.team;
      this.stats.myCells += n;
      this.stats.myCaptures += caps;
    }
    this.stats.tx++;
    this.stats.cells += n;
    this.stats.players.add(ev.player.toLowerCase());
    this.painted.set(ev.player.toLowerCase(), (this.painted.get(ev.player.toLowerCase()) ?? 0) + n);
    this.txTimes.push(Date.now());
    this.feed.unshift({ id: ++this.feedId, player: ev.player, team: ev.team, cells: n, captures: caps, at: Date.now() });
    if (this.feed.length > 40) this.feed.length = 40;
    this.emit();
    return caps;
  }

  addPing(p: Ping) {
    this.pings = [...this.pings.filter((x) => Date.now() - x.at < 10_000), p];
    this.emit();
  }

  /** Son 10 saniyedeki işlem hızı */
  tps() {
    const now = Date.now();
    this.txTimes = this.txTimes.filter((t) => now - t < 10_000);
    return this.txTimes.length / 10;
  }

  /** Yeni tur: harita ve tur içi her şey sıfırlanır */
  reset(id: number, endsAt: number) {
    seedBases(this.cells);
    this.stamps.fill(0);
    this.round = { id, endsAt };
    this.spawns.clear();
    this.feed = [];
    this.pings = [];
    this.pending.clear();
    this.flashes.clear();
    this.eventBonus = [0, 0, 0, 0];
    this.paidEvents.clear();
    this.lockedTeam = null;
    this.final = null;
    this.pot = 0;
    this.painted.clear();
    this.ranking = new Ranking();
    this.emptyCount = 0;
    this.txTimes = [];
    this.myInk = { ink: INK_BASE, at: Date.now() };
    this.stats = { tx: 0, cells: 0, players: new Set(), myCells: 0, myCaptures: 0 };
    this.emit();
  }

  /** Haritayı topluca yükler (zincirden anlık görüntü) */
  load(cells: Uint8Array, order: number) {
    this.cells.set(cells);
    this.stamps.fill(order);
    this.emit();
  }

  /** Biten olayın bonusunu bir kez dağıtır; tur süresi içinde olanları sayar */
  settleEvents(now = Date.now()) {
    const ev = lastFinished(now);
    if (this.paidEvents.has(ev.id) || now - ev.endsAt > 5000) return null;
    if (this.round.endsAt && ev.endsAt > this.round.endsAt) return null;
    this.paidEvents.add(ev.id);
    const h = eventHolder(ev, this.cells);
    if (h !== null) { this.eventBonus[h] += ev.bonus; this.emit(); }
    return { ev, holder: h };
  }

  activeEvent(now = Date.now()) { return activeEvent(now); }

  /** Puan: hücre başına 1 + ilçe hakimiyeti + simge noktalar + olay bonusları */
  /** puanı en yüksek takım */
  leader(): TeamScore { return this.scores().sort((a, b) => b.score - a.score)[0]; }

  scores(): TeamScore[] {
    const out: TeamScore[] = [0, 1, 2, 3].map((t) => ({ team: t, cells: 0, districts: [], landmarks: [], bonus: this.eventBonus[t], score: 0 }));
    const per = DISTRICT_NAMES.map(() => [0, 0, 0, 0]);
    for (let c = 0; c < CELLS; c++) {
      const v = this.cells[c];
      if (!v || baseTeam(c)) continue;
      out[v - 1].cells++;
      per[DISTRICT[c] - 1][v - 1]++;
    }
    per.forEach((n, d) => {
      const owner = districtOwner(n, d);
      if (owner >= 0) out[owner].districts.push(d);
    });
    LANDMARKS.forEach((l, i) => { const v = this.cells[l.cell]; if (v) out[v - 1].landmarks.push(i); });
    for (const s of out) {
      s.score = s.cells + s.districts.length * DISTRICT_BONUS + s.landmarks.reduce((a, i) => a + LANDMARKS[i].bonus, 0) + s.bonus;
    }
    return out;
  }
}

export const BASE_CELLS = BASES.length;
