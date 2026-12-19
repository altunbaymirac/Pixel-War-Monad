import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AttackManager } from "../game/attack";
import { bordersTeam, COST_ENEMY } from "../game/rules";
import { TEAMS } from "../game/teams";
import { MapView, type Focus } from "./MapView";
import { EventBox, Leaderboard, PlayerBoard, Timer, Winner } from "./parts";
import { go, useEngine, useNow, useStatus, useStore } from "./hooks";
import { sfx, unlockAudio } from "./sound";

const SHARES = [10, 25, 50, 75, 100];
const COACH_KEY = "pw-coach";
interface Learned { expand?: boolean; attack?: boolean }
interface Toast { id: number; text: string; err?: boolean }

export function Play() {
  const engine = useEngine();
  const store = useStore();
  const standings = useRef<HTMLDialogElement>(null);
  const status = useStatus();
  const [mgr] = useState(() => new AttackManager(engine));
  useSyncExternalStore((cb) => mgr.subscribe(cb), () => mgr.version);
  const [share, setShare] = useState(50);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [focus, setFocus] = useState<Focus>({ n: 0, fit: true });
  const [spawning, setSpawning] = useState(false);
  const [closed, setClosed] = useState(0);
  const [learned, setLearned] = useState<Learned>(() => {
    try { return JSON.parse(localStorage.getItem(COACH_KEY) || "{}") as Learned; } catch { return {}; }
  });
  const [done, setDone] = useState(false);
  const tid = useRef(0);
  const seenPings = useRef(new Set<string>());
  const lastPing = useRef(0);
  const mySpawn = store.spawnOf(engine.address);
  const team = engine.team;

  useEffect(() => { if (team === null) go("/"); }, [team]);
  useEffect(() => { mgr.start(); return () => mgr.stop(); }, [mgr]);
  // doğduysan kamera oraya
  useEffect(() => { if (mySpawn) setFocus((f) => ({ n: f.n + 1, cell: mySpawn.center })); }, [mySpawn?.center]); // eslint-disable-line react-hooks/exhaustive-deps

  const toast = useCallback((text: string, err = false) => {
    const id = ++tid.current;
    setToasts((t) => (t.some((x) => x.text === text) ? t : [{ id, text, err }, ...t].slice(0, 2)));
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2200);
  }, []);

  const learn = useCallback((k: keyof Learned) => {
    setLearned((l) => {
      if (l[k]) return l;
      const n = { ...l, [k]: true };
      localStorage.setItem(COACH_KEY, JSON.stringify(n));
      if (n.expand && n.attack) { setDone(true); setTimeout(() => setDone(false), 5000); }
      return n;
    });
  }, []);

  useEffect(() => {
    mgr.onError = (m) => { sfx.deny(); toast(m, true); };
    mgr.onStep = (cells, caps) => { if (caps) sfx.capture(); else if (cells) sfx.paint(); };
  }, [mgr, toast]);

  // takım arkadaşlarının sinyalleri
  useEffect(() => {
    for (const pg of store.pings) {
      if (seenPings.current.has(pg.id)) continue;
      seenPings.current.add(pg.id);
      if (pg.team !== team || pg.player.toLowerCase() === engine.address.toLowerCase() || Date.now() - pg.at > 3000) continue;
      sfx.ping();
      toast(`📍 ${store.nameOf(pg.player)}: buraya gel!`);
    }
  });

  const onTap = useCallback((cell: number) => {
    unlockAudio();
    if (!store.spawnOf(engine.address)) {
      if (spawning) return;
      setSpawning(true);
      engine.spawn(cell)
        .then(() => { sfx.spawn(); toast("🎯 Doğdun!"); })
        .catch((e: Error) => { sfx.deny(); toast(e.message, true); })
        .finally(() => setSpawning(false));
      return;
    }
    const v = store.cells[cell];
    const err = mgr.tap(cell, share);
    if (err) { sfx.deny(); toast(err, true); return; }
    learn(v && v !== (engine.team ?? -1) + 1 ? "attack" : "expand");
  }, [engine, store, mgr, share, spawning, toast, learn]);

  const onExpand = () => {
    unlockAudio();
    const err = mgr.expand(share);
    if (err) { sfx.deny(); toast(err, true); return; }
    learn("expand");
  };

  const onLongPress = useCallback((cell: number) => {
    if (Date.now() - lastPing.current < 2000) return;
    lastPing.current = Date.now();
    sfx.ping();
    void engine.ping(cell, 0);
    toast("📍 Takımına sinyal gönderildi");
  }, [engine, toast]);

  if (team === null) return null;
  const t = TEAMS[team];
  const scores = store.scores();
  const rank = [...scores].sort((a, b) => b.score - a.score).findIndex((s) => s.team === team) + 1;

  // rehber: doğ → yayıl → rakibe değince saldır
  let coach: { step: string; text: string; expand?: boolean } | null = null;
  if (mySpawn && !learned.expand) coach = { step: "1/2", text: "🌍 Yayıl'a bas: etrafındaki boş yerleri kap", expand: true };
  else if (mySpawn && !learned.attack) {
    const touching = TEAMS.some((o) => o.id !== team && bordersTeam(store.cells, team + 1, o.id + 1));
    coach = touching
      ? { step: "2/2", text: "⚔️ Sınırındaki rakip renge dokun: saldır!" }
      : { step: "2/2", text: "🌍 Yayılmaya devam et: rakip renge değince ona dokunup saldır", expand: true };
  } else if (done) coach = { step: "✓", text: "Hazırsın! Asker dolunca yayıl ya da saldır. En yüksek puan kazanır." };

  return (
    <div className="play" style={{ "--c": t.color, "--g": t.glow } as React.CSSProperties}>
      <header className="top">
        <button className="chip" onClick={() => go("/")}>{t.emoji} {t.name}</button>
        {store.round.endsAt > 0 && <Timer />}
        <button className="chip rank-open" aria-haspopup="dialog" onClick={() => standings.current?.showModal()}>🏆 Sıralama</button>
        <div className="chip mono rank-summary">{rank}. sıra · {scores[team].score.toLocaleString("tr")} puan</div>
      </header>
      {status.needsGas && <div className="gas">⛽ Gas geliyor… cüzdanına test MON gönderiliyor. {status.error}</div>}
      <div className="battle-layout">
        <aside className="battle-board"><h3>Takımlar</h3><Leaderboard /></aside>
        <main className="stage">
        <MapView store={store} interactive team={team} me={engine.address} spawnMode={!mySpawn} focus={focus}
          targets={mgr.active().map((a) => a.target)} onTap={onTap} onLongPress={onLongPress} />
        <div className="overlay-top"><EventBox /></div>
        {mySpawn && !mgr.active().length && <div className="personal-score">Puanım · {store.ranking.rows.get(engine.address.toLowerCase())?.points ?? 0}</div>}
        {!mySpawn && (
          <div className="spawn-tip">
            <b>{spawning ? "Doğuluyor…" : "📍 Doğacağın yere dokun"}</b>
            <span>Parlayan boş alanlardan birini seç</span>
            {store.entryFee > 0 && <span className="fee">Giriş {store.entryFee.toLocaleString("tr")} MON · tamamı ödül havuzuna</span>}
          </div>
        )}
        <div className="toasts">{toasts.map((x) => <div key={x.id} className={`toast ${x.err ? "err" : ""}`}>{x.text}</div>)}</div>
        {coach && (
          <div className={`coach ${coach.expand ? "to-expand" : ""}`} key={coach.text}>
            <span className="coach-step">{coach.step}</span><span>{coach.text}</span>
          </div>
        )}
        {mgr.active().length > 0 && (
          <div className="attacks">
            {mgr.active().map((a) => (
              <button key={a.id} className="atk" onClick={() => mgr.cancel(a.id)} aria-label="Durdur">
                {a.kind === "expand" ? "🌍" : "⚔️"} {Math.max(0, a.budget - a.spent).toLocaleString("tr", {maximumFractionDigits:2})} <span>×</span>
              </button>
            ))}
          </div>
        )}
        <button className="home" aria-label="Doğduğum yere dön"
          onClick={() => setFocus((f) => (mySpawn ? { n: f.n + 1, cell: mySpawn.center } : { n: f.n + 1, fit: true }))}>⌂</button>
        </main>
        <aside className="battle-board"><h3>Oyuncular</h3><PlayerBoard /></aside>
      </div>
      <dialog className="rank-dialog" ref={standings} aria-label="Canlı sıralama">
        <form method="dialog"><strong>Canlı sıralama</strong><button className="chip">Kapat ×</button></form>
        <h3>Takımlar</h3><Leaderboard />
        <h3>Oyuncular</h3><PlayerBoard />
      </dialog>
      <footer className={`bar ${mySpawn ? "" : "off"}`}>
        <Troops share={share} setShare={setShare} reserved={mgr.reserved()} team={team} />
        <button className={`expand ${coach?.expand ? "pulse" : ""}`} onClick={onExpand} disabled={!mySpawn}>🌍 Yayıl</button>
      </footer>
      {closed !== store.round.id && <Winner onClose={() => setClosed(store.round.id)} />}
    </div>
  );
}

/** − [asker çubuğu] + : soluk dolgu depodaki asker, parlak dolgu gönderilecek pay */
function Troops({ share, setShare, reserved, team }: { share: number; setShare: (n: number) => void; reserved: number; team: number }) {
  const store = useStore();
  useNow(150);
  const { ink, max } = store.inkNow(team);
  const free = Math.max(0, ink - reserved);
  const pct = (free / max) * 100;
  const send = Math.floor((free * share) / 100);
  const k = SHARES.indexOf(share);
  return (
    <div className={`troops ${free < COST_ENEMY ? "low" : ""}`}>
      <button onClick={() => setShare(SHARES[Math.max(0, k - 1)])} disabled={k <= 0} aria-label="Daha az asker">−</button>
      <div className="troop-bar" aria-label={`${send} asker gönderilecek, depoda ${Math.floor(free)} / ${max}`}>
        <i className="stock" style={{ width: `${pct}%` }} />
        <i className="send" style={{ width: `${(pct * share) / 100}%` }} />
        <span><b>{send}<small> asker</small></b><em>%{share}</em></span>
      </div>
      <button onClick={() => setShare(SHARES[Math.min(SHARES.length - 1, k + 1)])} disabled={k >= SHARES.length - 1} aria-label="Daha çok asker">+</button>
    </div>
  );
}
