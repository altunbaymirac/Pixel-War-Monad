/**
 * Monad motoru: tarayıcıda geçici (burner) cüzdan, her hamle gerçek bir işlem.
 * Durum zincirden okunur: açılışta tek çağrıyla harita, sonra olay günlükleri.
 */
import {
  createPublicClient, createWalletClient, defineChain, fallback, http, parseEventLogs,
  type Account, type Chain, type PublicClient, type WalletClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { GREEDY_ABI, GREEDY_BYTECODE, PIXELWAR_ABI } from "./abi.gen";
import { CHAIN, RPCS } from "./config";
import { MSG, type Engine, type EngineStatus, type PaintResult } from "./engine";
import { GameStore } from "./store";
import { MAX_BATCH, canSpawn, simulate, inkCap } from "./rules";

const MIN_GAS = 8n * 10n ** 16n; // 0.08 MON altına inince arkada dolum istenir (oyuncu beklemez)
const LOW_GAS = 3n * 10n ** 16n; // bunun altı: en küçük hamle bile gitmez, "gas geliyor" göster
const MAX_FEE = 130n * 10n ** 9n; // gwei üst sınırı: Monad gas limiti × ücret kadar bakiye ister
const MAX_RANGE = 100n; // tek getLogs çağrısında en çok blok

/** UTF-8 bayt sınırına göre kırp (kontrat adı en çok 24 bayt) */
function clipBytes(s: string, max: number) {
  const enc = new TextEncoder();
  let out = "";
  for (const ch of s) { if (enc.encode(out + ch).length > max) break; out += ch; }
  return out;
}

export class ChainEngine implements Engine {
  kind = "chain" as const;
  label: string;
  store = new GameStore();
  address: `0x${string}`;
  team: number | null = null;
  name = "";
  private chain: Chain;
  private account: Account;
  private pub: PublicClient;
  private wallet: WalletClient;
  private from = 0n;
  private pending = 0;
  private error = "";
  private balance = 0n;
  private funding = 0;
  private statusFns = new Set<() => void>();
  private polling = false;
  private projector = location.hash.startsWith("#/screen");

  constructor() {
    this.chain = defineChain({
      id: CHAIN.chainId, name: CHAIN.chainId === 10143 ? "Monad Testnet" : "Lokal",
      nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
      rpcUrls: { default: { http: [CHAIN.rpc] } },
    });
    this.label = CHAIN.chainId === 10143 ? "Monad Testnet" : `Lokal zincir (${CHAIN.chainId})`;
    let key = localStorage.getItem("pw-burner") as `0x${string}` | null;
    if (!key) { key = generatePrivateKey(); localStorage.setItem("pw-burner", key); }
    this.account = privateKeyToAccount(key);
    this.address = this.account.address;
    // 429 alınca beklemeden yedek RPC'ye geç
    const transport = fallback(RPCS.map((u) => http(u, { batch: true, retryCount: 0, timeout: 8_000 })), { retryCount: 2 });
    this.pub = createPublicClient({ chain: this.chain, transport }) as PublicClient;
    this.wallet = createWalletClient({ chain: this.chain, transport, account: this.account });
    this.name = localStorage.getItem("pw-name") ?? "";
    const t = localStorage.getItem(`pw-team-${CHAIN.address}`);
    this.team = t === null ? null : Number(t);
  }

  private read<T>(functionName: string, args: unknown[] = []): Promise<T> {
    return this.pub.readContract({ address: CHAIN.address!, abi: PIXELWAR_ABI, functionName: functionName as never, args: args as never }) as Promise<T>;
  }

  async start() {
    await this.loadAll();
    const loop = async () => {
      await this.poll();
      setTimeout(loop, document.hidden ? 4000 : this.projector ? 600 : 1500);
    };
    setTimeout(loop, 500);
    setInterval(() => this.store.settleEvents(), 1000);
    if (!this.projector) {
      setInterval(() => void this.checkGas(), 10_000);
      void this.checkGas();
    }
  }

  /**
   * Açılış: tur, harita ve benim durumum tek toplu istekte (viem batch) gelir, ekran hemen açılır.
   * Geçmiş (doğma işaretleri, adlar), ajanlar ve kupa kontrolü arkada paralel yüklenir.
   */
  private async loadAll() {
    const mine = !this.projector;
    const [head, round, end, snap, p, inkOf, myName, start] = await Promise.all([
      this.pub.getBlockNumber({ cacheTime: 0 }),
      this.read<number>("round"),
      this.read<bigint>("roundEnd"),
      this.read<`0x${string}`>("snapshot", []),
      mine ? this.read<readonly [number, number, number, number, number, bigint]>("players", [this.address]) : null,
      mine ? this.read<readonly [bigint, bigint, bigint]>("inkOf", [this.address]) : null,
      mine ? this.read<string>("nameOf", [this.address]) : null,
      this.read<bigint>("roundStartBlock"),
    ]);
    this.store.reset(Number(round), end ? Number(end) * 1000 : 0);
    void this.loadPrize(Number(round)).catch(() => {});
    const bytes = Uint8Array.from(snap.slice(2).match(/../g)!.map((h) => parseInt(h, 16)));
    this.store.load(bytes, Number(head) * 1e5 + 99_999);
    this.store.block = Number(head);
    const nameWindow = head > 800n ? head - 800n : 0n;
    this.from = start < nameWindow ? start : nameWindow;
    this.historyEnd = head;
    if (p) this.applyMe(Number(round), p);
    if (inkOf) this.store.myInk = { ink: Number(inkOf[0]) / 100, at: Date.now() };
    if (myName && !this.name) { this.name = myName; localStorage.setItem("pw-name", myName); }
    if (this.name) this.store.setName(this.address, this.name);
    this.store.emit();

    void this.poll();
    void this.loadAgents().catch(() => {});
    void (async () => {
      // biten tur ilan edildiyse göster; kupam bekliyorsa bas
      if (end && Date.now() / 1000 > Number(end)) {
        const w = await this.read<number>("winnerOf", [round]);
        if (w) { this.store.final = { round: Number(round), team: w - 1, cells: 0 }; this.store.emit(); void this.loadPrize(Number(round)).catch(() => {}); }
      }
      await this.maybeClaim();
    })().catch(() => {});
  }

  private historyEnd = -1n;
  private fee = 0n;

  /** Giriş ücreti, havuz ve (ilan edildiyse) kazanan başına pay */
  private async loadPrize(round: number) {
    const [fee, prize] = await Promise.all([
      this.read<bigint>("entryFee"),
      this.read<readonly [bigint, bigint, readonly number[]]>("prizeOf", [round]),
    ]);
    this.fee = fee;
    this.store.entryFee = Number(fee) / 1e18;
    if (round !== this.store.round.id) return;
    this.store.pot = Number(prize[0]) / 1e18;
    if (this.store.final && prize[1] > 0n) this.store.final = { ...this.store.final, prize: Number(prize[1]) / 1e18 };
    this.store.emit();
  }

  private applyMe(round: number, p: readonly [number, number, number, number, number, bigint]) {
    const [pr, team1, spawn1] = p;
    if (pr === round && team1 > 0) {
      this.store.lockedTeam = team1 - 1;
      this.store.emptyCount = p[3];
      this.team = team1 - 1;
      localStorage.setItem(`pw-team-${CHAIN.address}`, String(this.team));
      if (spawn1 > 0 && !this.store.spawnOf(this.address)) this.store.addSpawn({ player: this.address, team: team1 - 1, center: spawn1 - 1 });
    }
  }

  private async syncInk() {
    const [ink] = await this.read<readonly [bigint, bigint, bigint]>("inkOf", [this.address]);
    if (this.team === 3) {
      const p = await this.read<readonly number[]>("players", [this.address]);
      this.store.emptyCount = p[0] === this.store.round.id ? p[3] : 0;
    }
    this.store.myInk = { ink: Number(ink) / 100, at: Date.now() };
  }

  status(): EngineStatus { return { pending: this.pending, error: this.error, needsGas: !this.projector && this.balance < LOW_GAS }; }
  onStatus(fn: () => void) { this.statusFns.add(fn); return () => { this.statusFns.delete(fn); }; }
  private emitStatus() { for (const f of this.statusFns) f(); }

  async join(team: number) {
    if (this.store.lockedTeam !== null && this.store.lockedTeam !== team) throw new Error(MSG.locked);
    if (this.store.lockedTeam === null) this.store.myInk = { ink: inkCap(this.store.teamCells(team), team).max, at: Date.now() };
    this.projector = false;
    this.team = team;
    localStorage.setItem(`pw-team-${CHAIN.address}`, String(team));
    void this.checkGas();
  }

  setName(name: string) {
    this.name = name;
    localStorage.setItem("pw-name", name);
    this.store.setName(this.address, name);
    // zincire yazılmasını gas gelince dene
    void this.pushName();
  }
  private namePushed = "";
  private async pushName() {
    if (!this.name || this.namePushed === this.name || this.balance < MIN_GAS) return;
    this.namePushed = this.name;
    try {
      await this.wallet.writeContract({ address: CHAIN.address!, abi: PIXELWAR_ABI, functionName: "setName", args: [this.name.slice(0, 24)], gas: 70_000n, chain: this.chain, account: this.account });
    } catch { this.namePushed = ""; }
  }

  private async checkGas() {
    try {
      this.balance = await this.pub.getBalance({ address: this.address });
      if (this.balance < MIN_GAS && this.team !== null && Date.now() - this.funding > 20_000) {
        this.funding = Date.now();
        const r = await fetch("/api/fund", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: this.address }) });
        if (!r.ok) this.error = ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Gas dağıtıcı: ${r.status}`;
        else { this.error = ""; this.balance = await this.pub.getBalance({ address: this.address }); }
      }
      if (this.balance >= MIN_GAS) void this.pushName();
    } catch (e) {
      this.error = "RPC: " + (e as Error).message.slice(0, 60);
    }
    this.emitStatus();
  }

  /** Gönder, onayı bekle, bizim olayımızı hemen uygula */
  private async send(functionName: "paint" | "spawn" | "claimTrophy", args: unknown[], gas: bigint, value = 0n) {
    if (this.balance < MIN_GAS + value) void this.checkGas(); // arkada doldur, bu hamleyi bekletme
    if (this.balance < gas * MAX_FEE + value) throw new Error(value ? "Giriş ücreti için MON bekleniyor ⛽" : "Gas bekleniyor ⛽");
    this.pending++; this.emitStatus();
    try {
      const hash = await this.wallet.writeContract({ address: CHAIN.address!, abi: PIXELWAR_ABI, functionName, args: args as never, gas, value: value || undefined, chain: this.chain, account: this.account } as never);
      const rc = await this.pub.waitForTransactionReceipt({ hash, pollingInterval: 200 });
      // Monad gas limitinden ücretlendirir
      this.balance -= gas * (rc.effectiveGasPrice ?? 0n) + (rc.status === "success" ? value : 0n);
      if (rc.status !== "success") throw new Error("İşlem reddedildi");
      return this.applyLogs(rc.logs, rc.blockNumber);
    } catch (e) {
      const m = (e as { shortMessage?: string }).shortMessage ?? (e as Error).message;
      if (/insufficient|funds|invalid param/i.test(m)) { this.balance = 0n; void this.checkGas(); throw new Error("Gas bitti, yenisi geliyor ⛽"); }
      if (/WrongTeam/.test(m)) throw new Error(MSG.locked);
      if (/WrongFee/.test(m)) { void this.loadPrize(this.store.round.id).catch(() => {}); throw new Error("Giriş ücreti güncellendi, tekrar dokun"); }
      if (/AlreadySpawned/.test(m)) throw new Error(MSG.spawned);
      if (/Occupied/.test(m)) throw new Error("Burası az önce doldu, başka yer seç");
      if (/RoundOver/.test(m)) throw new Error(MSG.over);
      throw new Error(m.slice(0, 80));
    } finally {
      this.pending--; this.emitStatus();
    }
  }

  async spawn(center: number): Promise<PaintResult> {
    if (this.team === null) throw new Error(MSG.noTeam);
    if (this.store.spawnOf(this.address)) throw new Error(MSG.spawned);
    if (!canSpawn(this.store.cells, center)) throw new Error(MSG.badSpawn);
    // turdaki ilk hamle giriş ücretini öder (tamamı ödül havuzuna)
    const r = await this.send("spawn", [this.team, center], 420_000n, this.store.lockedTeam === null ? this.fee : 0n);
    return { cells: r.cells, captures: 0 };
  }

  async paint(list: number[]): Promise<PaintResult> {
    const team = this.team;
    if (team === null) throw new Error(MSG.noTeam);
    if (this.store.lockedTeam !== null && this.store.lockedTeam !== team) throw new Error(MSG.locked);
    const e = this.store.round.endsAt;
    if (e && Date.now() > e) throw new Error(MSG.over);
    const ink = this.store.inkNow(team).ink;
    const plan = simulate(this.store.cells, team + 1, list.slice(0, MAX_BATCH), ink, this.store.emptyCount);
    if (!plan.got.length) throw new Error(ink < 1 ? MSG.noInk : MSG.notAdjacent);
    this.store.spendInk(team, ink - plan.ink);
    for (const c of plan.got) this.store.pending.set(c, team + 1);
    this.store.emit();
    try {
      // sıkı gas limiti: Monad limitten ücretlendirir
      return await this.send("paint", [team, plan.got], 80_000n + 32_000n * BigInt(plan.got.length), this.store.lockedTeam === null ? this.fee : 0n);
    } finally {
      for (const c of plan.got) this.store.pending.delete(c);
      void this.syncInk();
      this.store.emit();
    }
  }

  async ping(cell: number, kind: number) {
    if (this.balance < MIN_GAS) return;
    await this.wallet.writeContract({ address: CHAIN.address!, abi: PIXELWAR_ABI, functionName: "ping", args: [cell, kind], gas: 70_000n, chain: this.chain, account: this.account }).catch(() => {});
  }

  async deployAgent(strategy: string, team: number, name: string) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(strategy)) throw new Error("Geçersiz kontrat adresi");
    if (this.balance < MIN_GAS) { void this.checkGas(); throw new Error("Gas bekleniyor ⛽ (önce bir takıma katıl)"); }
    const hash = await this.wallet.writeContract({ address: CHAIN.address!, abi: PIXELWAR_ABI, functionName: "deployAgent", args: [strategy as `0x${string}`, team, clipBytes(name, 24)], gas: 200_000n, chain: this.chain, account: this.account });
    const rc = await this.pub.waitForTransactionReceipt({ hash, pollingInterval: 200 });
    if (rc.status !== "success") throw new Error("Ajan kaydedilemedi (strateji kontratı mı? en çok 12 ajan)");
    this.applyLogs(rc.logs, rc.blockNumber);
    this.store.emit();
  }

  async createAgent(w: [number, number, number, number], team: number, name: string, onStep?: (s: string) => void) {
    if (this.store.agents.length >= 12) throw new Error("Sahada yer yok (en çok 12 ajan)");
    if (this.team === null) await this.join(team);
    if (this.balance < MIN_GAS) {
      onStep?.("Gas geliyor ⛽");
      for (let i = 0; i < 8 && this.balance < MIN_GAS; i++) { this.funding = 0; await this.checkGas(); if (this.balance < MIN_GAS) await new Promise((r) => setTimeout(r, 2500)); }
      if (this.balance < MIN_GAS) throw new Error("Gas gelmedi, biraz sonra tekrar dene");
    }
    onStep?.("1/2 Strateji kontratın zincire yükleniyor…");
    const hash = await this.wallet.deployContract({ abi: GREEDY_ABI, bytecode: GREEDY_BYTECODE, args: w, gas: 330_000n, chain: this.chain, account: this.account });
    const rc = await this.pub.waitForTransactionReceipt({ hash, pollingInterval: 200 });
    if (rc.status !== "success" || !rc.contractAddress) throw new Error("Strateji kontratı yüklenemedi");
    onStep?.("2/2 Takımına bağlanıyor…");
    await this.deployAgent(rc.contractAddress, team, name);
  }

  async tickAgents(token?: string) {
    await fetch("/api/tick", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
  }

  private async loadAgents() {
    const n = Number(await this.read<bigint>("agentCount"));
    const list = await Promise.all(Array.from({ length: n }, async (_, id) => {
      const [strategy, team, , , , owner] = await this.read<readonly [string, number, number, number, boolean, string]>("agents", [BigInt(id)]);
      const address = await this.read<string>("agentAddress", [BigInt(id)]);
      const name = await this.read<string>("nameOf", [address]);
      this.store.names.set(address.toLowerCase(), name);
      return { id, address, name, team: Number(team), strategy, owner };
    }));
    this.store.agents = list;
  }

  async finalize(winner: number, token?: string) {
    const r = await fetch("/api/finalize", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ round: this.store.round.id, winner, token }) });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `İlan edilemedi (${r.status})`);
  }

  /** Kazanan takımdaysam ve kupamı basmadıysam bas. Yeni turda oynamaya başlamadan önce çalışmalı. */
  private claiming = false;
  private async maybeClaim() {
    if (this.projector || this.claiming) return;
    this.claiming = true;
    try {
      const [pr, team1] = await this.read<readonly [number, number, number, number, number, bigint]>("players", [this.address]);
      if (!pr || !team1) return;
      const w = await this.read<number>("winnerOf", [pr]);
      if (w !== team1) return;
      if (await this.read<boolean>("claimed", [pr, this.address])) return;
      this.store.trophy = { round: pr, state: "minting" };
      this.store.emit();
      if (this.balance < MIN_GAS) await this.checkGas();
      for (let i = 0; i < 6 && this.balance < MIN_GAS; i++) { await new Promise((r) => setTimeout(r, 2500)); this.funding = 0; await this.checkGas(); }
      await this.send("claimTrophy", [], 250_000n); // Monad'da ilk basım ~196k
    } catch {
      if (this.store.trophy?.state === "minting") { this.store.trophy = { ...this.store.trophy, state: "error" }; this.store.emit(); }
    } finally {
      this.claiming = false;
    }
  }

  async newRound(seconds: number, token?: string) {
    const r = await fetch("/api/round", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ duration: seconds, token }) });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Tur başlatılamadı (${r.status})`);
  }

  // ------------------------------------------------------------ olaylar

  private seen = new Set<string>();

  private applyLogs(logs: Parameters<typeof parseEventLogs>[0]["logs"], block: bigint | null, history = false) {
    let cells = 0, captures = 0;
    const parsed = parseEventLogs({ abi: PIXELWAR_ABI, logs });
    for (const l of parsed) {
      const key = `${l.transactionHash}:${l.logIndex}`;
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      const args = l.args as Record<string, unknown>;
      const order = Number(l.blockNumber ?? block ?? 0n) * 1e5 + (l.logIndex ?? 0);
      switch (l.eventName) {
        case "RoundStarted": {
          const id = Number(args.round);
          if (!history && id > this.store.round.id) void this.loadAll();
          break;
        }
        case "Painted": {
          if (history || Number(args.round) !== this.store.round.id) break;
          const player = args.player as string;
          const list = (args.cells as readonly number[]).map(Number);
          const mine = player.toLowerCase() === this.address.toLowerCase();
          const caps = this.store.apply({ player, team: Number(args.team), cells: list, order, mine });
          if (mine) { cells += list.length; captures += caps; }
          break;
        }
        case "Spawned":
          if (Number(args.round) === this.store.round.id) this.store.addSpawn({ player: args.player as string, team: Number(args.team), center: Number(args.center) });
          break;
        case "AgentDeployed":
          if (!this.store.agents.some((a) => a.id === Number(args.id))) {
            this.store.agents = [...this.store.agents, { id: Number(args.id), address: "", name: args.name as string, team: Number(args.team), strategy: args.strategy as string, owner: args.owner as string }];
            void this.loadAgents().catch(() => {});
          }
          break;
        case "RoundFinalized":
          if (Number(args.round) !== this.store.round.id) break;
          this.store.final = { round: Number(args.round), team: Number(args.team), cells: Number(args.cells) };
          if (!history) void this.maybeClaim();
          void this.loadPrize(Number(args.round)).catch(() => {});
          break;
        case "EntryPaid":
          // geçmiş taraması havuza zaten dahil (loadPrize zincirden okudu); sadece canlı girişleri ekle
          if (!history && Number(args.round) === this.store.round.id) this.store.pot += Number(args.amount) / 1e18;
          break;
        case "TrophyClaimed":
          if ((args.player as string).toLowerCase() === this.address.toLowerCase()) {
            this.store.trophy = { round: Number(args.round), id: Number(args.tokenId), state: "done" };
          }
          break;
        case "Named":
          this.store.names.set((args.player as string).toLowerCase(), args.name as string);
          break;
        case "Pinged":
          if (!history) this.store.addPing({ id: key, player: args.player as string, team: Number(args.team), cell: Number(args.cell), kind: Number(args.kind), at: Date.now() });
          break;
      }
    }
    if (this.seen.size > 20_000) this.seen.clear();
    return { cells, captures };
  }

  private async scan(from: bigint, to: bigint, history = false) {
    for (let a = from; a <= to; a += MAX_RANGE) {
      const b = a + MAX_RANGE - 1n < to ? a + MAX_RANGE - 1n : to;
      const logs = await this.pub.getLogs({ address: CHAIN.address!, fromBlock: a, toBlock: b });
      // Receipts can arrive before earlier moves. Only the ordered RPC scan awards points.
      const spawns = new Set<string>();
      for (const log of parseEventLogs({ abi: PIXELWAR_ABI, logs })) {
        if (log.eventName === "Spawned") spawns.add(String(log.transactionHash));
        if (log.eventName !== "Painted" || Number(log.args.round) !== this.store.round.id) continue;
        if (history) { this.store.stats.tx++; this.store.stats.players.add(log.args.player.toLowerCase()); }
        this.store.ranking.apply({
          player: log.args.player, team: Number(log.args.team), cells: Array.from(log.args.cells),
          order: Number(log.blockNumber) * 1e5 + Number(log.logIndex),
        }, spawns.has(String(log.transactionHash)), history);
      }
      this.applyLogs(logs, null, history);
    }
    this.store.emit();
  }

  private async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      // Replay in order before live events. Retry only unfinished ranges on RPC errors.
      while (this.from <= this.historyEnd) {
        const last = this.from + MAX_RANGE - 1n;
        const to = last < this.historyEnd ? last : this.historyEnd;
        await this.scan(this.from, to, true);
        this.from = to + 1n;
      }
      const head = await this.pub.getBlockNumber({ cacheTime: 0 });
      this.store.block = Number(head);
      if (head >= this.from) {
        const to = head - this.from > MAX_RANGE ? this.from + MAX_RANGE : head;
        await this.scan(this.from, to);
        this.from = to + 1n;
      }
      if (this.error.startsWith("RPC")) { this.error = ""; this.emitStatus(); }
    } catch (e) {
      this.error = "RPC: " + ((e as { shortMessage?: string }).shortMessage ?? (e as Error).message).slice(0, 60);
      this.emitStatus();
    } finally {
      this.polling = false;
    }
  }
}
