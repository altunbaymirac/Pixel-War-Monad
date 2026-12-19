import { CHAIN } from "../game/config";
import { useEffect, useRef, useState } from "react";
import { MapView } from "./MapView";
import { EventBox, Feed, JoinQR, Leaderboard, Logo, NetBadge, PlayerBoard, Pot, Stats, Timer, Winner } from "./parts";
import { AgentList } from "./Agents";
import { useEngine, useNow, useStore } from "./hooks";
import { setSound, sfx, soundOn, unlockAudio } from "./sound";

/** Salondaki büyük ekran: harita, skor, canlı işlemler, QR */
export function Screen() {
  const store = useStore();
  const engine = useEngine();
  const now = useNow(500);
  const [closed, setClosed] = useState(0);
  const [panel, setPanel] = useState(false);
  const [sound, setS] = useState(soundOn());
  const lastEv = useRef(-1);
  const notice = store.ranking.notice;
  const ev = store.activeEvent(now);

  // yeni hedef duyurusunda gong, son saniyelerde tik
  useEffect(() => {
    if (ev && ev.id !== lastEv.current) { lastEv.current = ev.id; sfx.gong(); }
  }, [ev]);
  useEffect(() => {
    const end = store.round.endsAt;
    if (end && now >= end && now - end < 600) sfx.fanfare();
  }, [now, store.round.endsAt]);

  // süreli tur boyunca ajanları birkaç saniyede bir yürüt (yönetici parolası bu sekmede girildiyse)
  useEffect(() => {
    if (!store.agents.length) return;
    const id = window.setInterval(() => {
      const end = store.round.endsAt;
      const token = sessionStorage.getItem("pw-admin") ?? "";
      if (!end || Date.now() > end || (engine.kind === "chain" && CHAIN.chainId !== 31337 && !token)) return;
      void engine.tickAgents(token).catch(() => {});
    }, 6000); // bir adım ~1M gas: Monad limitten ücretlendirir
    return () => window.clearInterval(id);
  }, [store, engine, store.agents.length]);

  // tur bitince kazananı zincire yaz (yönetici parolası bu sekmede girildiyse): kupalar dağıtılır
  const finalized = useRef(0);
  useEffect(() => {
    const end = store.round.endsAt;
    if (!end || now < end + 1500 || store.final || finalized.current === store.round.id) return;
    const token = sessionStorage.getItem("pw-admin") ?? "";
    if (engine.kind === "chain" && CHAIN.chainId !== 31337 && !token) return;
    finalized.current = store.round.id;
    engine.finalize(store.leader().team, token).catch(() => { finalized.current = 0; });
  }, [now, store, engine]);

  // kazanan ekranda kaldıktan sonra yeni turu kendiliğinden başlat: oyun tur sonunda donmasın
  const restarted = useRef(0);
  useEffect(() => {
    const end = store.round.endsAt;
    if (!end || now < end + 25_000 || restarted.current === store.round.id) return;
    const token = sessionStorage.getItem("pw-admin") ?? "";
    if (engine.kind === "chain" && CHAIN.chainId !== 31337 && !token) return;
    restarted.current = store.round.id;
    const sec = Number(localStorage.getItem("pw-round-sec")) || 180;
    engine.newRound(sec, token).catch(() => { restarted.current = 0; });
  }, [now, store, engine]);

  return (
    <div className="screen" onPointerDown={unlockAudio}>
      <aside className="side">
        <a href="#/" aria-label="Takım seçimine dön"><Logo /></a>
        <Timer />
        <Pot />
        <h3>TAKIMLAR</h3>
        <Leaderboard />
        <div className="rules">
          <div><b>Dokun ⚔️</b> askerin sınırdan hedefe ilerler</div>
          <div><b>Asker 🪖</b> boş 1 · rakip 2 · Erciyes 2,54</div>
          <div><b>Hedef 🚩</b> 30 sn sonunda tutan takım +120 / +150</div>
          <div><b>Puan</b> piksel 1 · ilçe hakimiyeti +40 · simgeler</div>
        </div>
      </aside>
      <main className="screen-map">
        <MapView store={store} labels />
        <div className="screen-top"><EventBox big /></div>
        {notice && now - notice.time < 3200 && <div className="capture">{store.nameOf(notice.address)} · {notice.district} +10</div>}
        <div className="screen-net"><NetBadge /></div>
      </main>
      <aside className="side">
        <h3>OYUNCULAR</h3>
        <PlayerBoard />
        {store.agents.length > 0 && <><h3>🤖 AJAN SAVAŞI</h3><AgentList compact /></>}
        <h3 className="feed-label">CANLI İŞLEMLER</h3>
        <Feed limit={2} />
        <JoinQR size={98} />
        <div className="host-btns">
          <button className="icon" onClick={() => { const v = !sound; setSound(v); setS(v); if (v) { unlockAudio(); sfx.gong(); } }}>{sound ? "🔊" : "🔇"}</button>
          <button className="icon" onClick={() => setPanel((p) => !p)}>⚙︎</button>
        </div>
        {panel && <HostPanel onRound={() => setClosed(0)} />}
      </aside>
      <Stats />
      {closed !== store.round.id && <Winner onClose={() => setClosed(store.round.id)} />}
    </div>
  );
}

function HostPanel({ onRound }: { onRound: () => void }) {
  const engine = useEngine();
  const store = useStore();
  const [token, setToken] = useState(() => sessionStorage.getItem("pw-admin") ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const start = async (sec: number) => {
    setBusy(true); setMsg("");
    sessionStorage.setItem("pw-admin", token);
    if (sec) localStorage.setItem("pw-round-sec", String(sec));
    try {
      // biten tur ilan edilmediyse önce ilan et, kazananlar kupalarını alsın
      const end = store.round.endsAt;
      if (end && Date.now() > end && !store.final) {
        setMsg("Kazanan ilan ediliyor…");
        await engine.finalize(store.leader().team, token).catch(() => {});
        await new Promise((r) => setTimeout(r, 4000));
      }
      await engine.newRound(sec, token); onRound(); setMsg("Yeni tur başladı");
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="host">
      <b>Sunucu paneli</b>
      {engine.kind === "chain" && CHAIN.chainId !== 31337 && <input type="password" placeholder="Yönetici parolası" value={token} onChange={(e) => setToken(e.target.value)} />}
      <div className="host-row">
        {[60, 180, 300].map((s) => <button key={s} disabled={busy} onClick={() => start(s)}>{s / 60} dk</button>)}
        <button disabled={busy} onClick={() => start(0)}>∞</button>
      </div>
      {msg && <small>{msg}</small>}
    </div>
  );
}
