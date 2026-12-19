import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { TEAMS } from "../game/teams";
import { PLAYABLE, DISTRICT_NAMES, LANDMARKS } from "../game/map";
import { eventHolder, nextEvent } from "../game/events";
import { CHAIN } from "../game/config";
import { fmtTime, useEngine, useNow, useStore } from "./hooks";

export function Logo({ size = "md" }: { size?: "md" | "lg" }) {
  return (
    <div className={`logo logo-${size}`}>
      <span className="logo-k">KAYSERİ</span>
      <span className="logo-m">PIXEL <b>WAR</b></span>
    </div>
  );
}

export function NetBadge() {
  const e = useEngine();
  return <div className={`net net-${e.kind}`}><i />{e.label}</div>;
}

const mon = (v: number) => v.toLocaleString("tr", { maximumFractionDigits: 4 });

/** Tur ödül havuzu: giriş ücretlerinin tamamı kazanan takıma bölünür */
export function Pot() {
  const store = useStore();
  if (!store.entryFee && !store.pot) return null;
  return <div className="pot">💰 Havuz <b>{mon(store.pot)} MON</b><small>giriş {mon(store.entryFee)} MON · kazanan takıma</small></div>;
}

export function Timer() {
  const store = useStore();
  const now = useNow(250);
  const end = store.round.endsAt;
  if (!end) return <div className="timer">TUR {store.round.id} · SERBEST</div>;
  const left = end - now;
  return <div className={`timer ${left < 30_000 ? "hot" : ""}`}>TUR {store.round.id} · {left > 0 ? fmtTime(left) : "BİTTİ"}</div>;
}

/** Canlı olay: telefonda tek satırlık hap, projeksiyonda geniş kart */
export function EventBox({ big }: { big?: boolean }) {
  const store = useStore();
  const now = useNow(250);
  const end = store.round.endsAt;
  if (end && now > end) return null;
  const ev = store.activeEvent(now);
  if (!ev) {
    if (!big) return null;
    const nx = nextEvent(now);
    return <div className="event idle">⏳ Sıradaki hedef {Math.ceil((nx.startsAt - now) / 1000)} sn sonra</div>;
  }
  const left = Math.ceil((ev.endsAt - now) / 1000);
  const h = eventHolder(ev, store.cells);
  const t = h === null ? null : TEAMS[h];
  const style = t ? ({ "--c": t.color } as React.CSSProperties) : undefined;
  if (!big) {
    return (
      <div className={`ev-pill ${left <= 5 ? "hot" : ""}`} style={style}>
        {ev.emoji} Tut: {ev.title} <b>+{ev.bonus}</b> <span>{left} sn</span>
      </div>
    );
  }
  return (
    <div className={`event ${left <= 5 ? "hot" : ""}`} style={style}>
      <span className="ev-emoji">{ev.emoji}</span>
      <span className="ev-body">
        <b>HEDEF: {ev.title} <em>+{ev.bonus}</em></b>
        <small>{t ? <>şu an {t.emoji} {t.name} tutuyor</> : "şu an kimsede değil"} · süre bitince tutan takım alır</small>
      </span>
      <span className="ev-time">{left}</span>
    </div>
  );
}

export function Leaderboard() {
  const store = useStore();
  const scores = store.scores().sort((a, b) => b.score - a.score);
  const top = Math.max(1, scores[0].score);
  return (
    <div className="board">
      {scores.map((s, i) => {
        const t = TEAMS[s.team];
        return (
          <div key={s.team} className="board-row" style={{ "--c": t.color, "--g": t.glow } as React.CSSProperties}>
            <span className="br-rank">{i + 1}</span>
            <span className="br-emoji">{t.emoji}</span>
            <span className="br-main">
              <span className="br-name">{t.name}</span>
              <span className="br-bar"><i style={{ width: `${(s.score / top) * 100}%` }} /></span>
              <span className="br-meta">
                %{(s.cells * 100 / PLAYABLE).toFixed(1)} · {[...store.ranking.rows.values()].filter(r => r.team === s.team).length} oyuncu · {s.districts.length} ilçe{s.landmarks.length ? ` · ${s.landmarks.map((l) => LANDMARKS[l].emoji).join("")}` : ""}{s.bonus ? ` · 🚩+${s.bonus}` : ""}
              </span>
            </span>
            <span className="br-score">{s.score.toLocaleString("tr")}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Feed({ limit = 12 }: { limit?: number }) {
  const store = useStore();
  return (
    <div className="feed">
      {store.feed.slice(0, limit).map((f) => {
        const t = TEAMS[f.team];
        return (
          <div key={f.id} className="feed-row" style={{ "--c": t.color } as React.CSSProperties}>
            <i />
            <span className="fr-name">{store.nameOf(f.player)}</span>
            <span className="fr-what">{f.captures ? `⚔️ ${f.captures} ele geçirdi` : `+${f.cells} piksel`}</span>
          </div>
        );
      })}
      {!store.feed.length && <div className="muted">İlk hamle bekleniyor…</div>}
    </div>
  );
}

export function Stats() {
  const store = useStore();
  useNow(1000);
  const items = [
    ["BLOK", "#" + store.block.toLocaleString("tr")],
    ["OYUN TPS", store.tps().toFixed(1)],
    ["İŞLEM", store.stats.tx.toLocaleString("tr")],
    ["OYUNCU", String(store.ranking.rows.size)],
  ];
  return (
    <div className="stats">
      {items.map(([k, v]) => <div key={k} className="stat"><small>{k}</small><b>{v}</b></div>)}
    </div>
  );
}

const PUBLIC_URL = ((import.meta.env.VITE_PUBLIC_URL as string | undefined) || "https://kayseri-pixel-war.vercel.app").replace(/\/$/, "");

export function JoinQR({ size = 150 }: { size?: number }) {
  // projeksiyon localhost'tan açılsa da telefonlar canlı adrese gitsin
  const local = /^(localhost|127\.|0\.0\.0\.0)/.test(location.hostname);
  const url = local ? `${PUBLIC_URL}/#/` : `${location.origin}${location.pathname}${location.search}#/`;
  const [src, setSrc] = useState("");
  useEffect(() => { void QRCode.toDataURL(url, { margin: 1, width: size * 2, color: { dark: "#0b0820", light: "#ffffff" } }).then(setSrc); }, [url, size]);
  return (
    <div className="qr">
      {src && <img src={src} width={size} height={size} alt="Katılmak için tara" />}
      <div>
        <b>Tara, takımını seç, boya!</b>
        <small>{url.replace(/^https?:\/\//, "").replace(/#\/$/, "")}</small>
      </div>
    </div>
  );
}

/** Tur bitince kazanan */
/** Kupa NFT'si: ilan edildi mi, benimki basıldı mı */
function TrophyNote() {
  const store = useStore();
  const engine = useEngine();
  const f = store.final?.round === store.round.id ? store.final : null;
  const mine = store.trophy;
  if (mine?.state === "done" && mine.id) {
    if (CHAIN.chainId === 31337) return <div className="w-trophy done">🏆 Yerel kupa #{mine.id} cüzdanında</div>;
    return (
      <a className="w-trophy done" href={`${CHAIN.explorer}/address/${CHAIN.address}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
        🏆 Kupa NFT #{mine.id} cüzdanında ↗
      </a>
    );
  }
  if (mine?.state === "minting") return <div className="w-trophy">🏆 Kupa NFT'n zincirde basılıyor…</div>;
  if (mine?.state === "error") return <div className="w-trophy">Kupa basılamadı, sayfayı yenileyince tekrar denenir</div>;
  if (!f) return <div className="w-trophy dim">🏆 Kazanan ilan edilince takımın her oyuncusuna kupa NFT'si</div>;
  const iWon = engine.team === f.team && store.lockedTeam === f.team;
  const prize = f.prize ? ` + kişi başı ${mon(f.prize)} MON` : "";
  return <div className="w-trophy">🏆 Kupa NFT'leri{prize} {TEAMS[f.team].name} oyuncularına{iWon ? " · seninki geliyor" : ""}</div>;
}

export function Winner({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const now = useNow(500);
  const end = store.round.endsAt;
  if (!end || now < end) return null;
  const s = store.scores().sort((a, b) => b.score - a.score)[0];
  const t = TEAMS[s.team];
  return (
    <div className="winner" onClick={onClose} style={{ "--c": t.color, "--g": t.glow } as React.CSSProperties}>
      <div className="winner-card">
        <small>TUR {store.round.id} BİTTİ · KAZANAN</small>
        <div className="w-emoji">{t.emoji}</div>
        <div className="w-name">{t.name}</div>
        <div className="w-meta">{s.score.toLocaleString("tr")} puan · {s.districts.map((d) => DISTRICT_NAMES[d]).join(", ") || "ilçe yok"}</div>
        <TrophyNote />
        <small>kapatmak için dokun</small>
      </div>
    </div>
  );
}

export function PlayerBoard() {
  const store = useStore();
  const me = useEngine().address.toLowerCase();
  const rows = [...store.ranking.rows.values()].sort((a,b) => b.points - a.points || a.address.localeCompare(b.address));
  return <div className="players">
    {!rows.length && <p className="muted">İlk oyuncu bekleniyor…</p>}
    {rows.map(({address, team, points}, i) => {
      const t = TEAMS[team];
      return <div key={address} className="player-row" aria-current={address === me ? "true" : undefined} style={{"--c": t.color, "--g": t.glow} as React.CSSProperties}>
        <small>{i+1}</small><span>{t.emoji}</span>
        <strong>{address === me && "Sen · "}{store.agentOf(address)?.name ?? store.nameOf(address)}</strong><b>{points}</b>
      </div>;
    })}
  </div>;
}
