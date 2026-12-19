import { useState } from "react";
import { PASSIVES, TEAMS } from "../game/teams";
import { PLAYABLE } from "../game/map";
import { MapView } from "./MapView";
import { Logo, NetBadge, Pot } from "./parts";
import { go, useEngine, useStore } from "./hooks";
import { unlockAudio } from "./sound";

const PLACES = ["Talaslı", "Melikgazili", "Kocasinanlı", "Hacılarlı", "İncesulu", "Develili", "Erciyesli", "Yahyalılı", "Bünyanlı", "Tomarzalı"];
const PEOPLE = ["Ayşe", "Mehmet", "Zeynep", "Ali", "Elif", "Mustafa", "Fatma", "Emre", "Esra", "Yusuf", "Selin", "Burak"];
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
export const randomName = () => `${pick(PLACES)} ${pick(PEOPLE)}`;

export function Landing() {
  const engine = useEngine();
  const store = useStore();
  const [name, setName] = useState(() => engine.name || randomName());
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const scores = store.scores();
  const locked = store.lockedTeam;

  const join = async (team: number) => {
    unlockAudio();
    setBusy(team); setErr("");
    try {
      const n = name.trim().slice(0, 24) || randomName();
      if (n !== engine.name) engine.setName(n);
      await engine.join(team);
      go("/play");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="landing">
      <div className="landing-bg"><MapView store={store} /></div>
      <div className="landing-in">
        <NetBadge />
        <Logo size="lg" />
        <p className="lede">
          <b>Takımını seç, Kayseri'yi boya.</b><br />
          İlçeleri ele geçir, takımına puan kazandır. En yüksek skoru alan takım kazanır.
        </p>
        <Pot />
        <label className="name">
          <span>Takma adın</span>
          <input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder="ör. Talaslı Ayşe" />
        </label>
        <div className="teams">
          {TEAMS.map((t) => {
            const s = scores[t.id];
            const off = locked !== null && locked !== t.id;
            return (
              <button key={t.id} className={`team ${engine.team === t.id ? "current" : ""}`} disabled={busy !== null || off}
                style={{ "--c": t.color, "--g": t.glow } as React.CSSProperties} onClick={() => join(t.id)}>
                <span className="t-emoji">{t.emoji}</span>
                <span className="t-name">{t.name}</span>
                <span className="t-slogan">{t.slogan}</span>
                <span className="perk"><b>{PASSIVES[t.id].title}</b>{PASSIVES[t.id].text}</span>
                <span className="t-stat">{[...store.ranking.rows.values()].filter(r => r.team === t.id).length} oyuncu · %{((s.cells / PLAYABLE) * 100).toFixed(1)} · {s.districts.length} ilçe</span>
                <span className="t-cta">{off ? "Bu tur kilitli" : busy === t.id ? "Katılıyor…" : engine.team === t.id ? "Devam et →" : "Katıl →"}</span>
              </button>
            );
          })}
        </div>
        {err && <div className="error">{err}</div>}
        <nav className="links">
          <a href="#/how">❓ Nasıl oynanır</a>
          <a href="#/agents">🤖 Ajan savaşı</a>
          <a href="#/screen">📺 Projeksiyon</a>
        </nav>
      </div>
    </div>
  );
}

export function HowTo() {
  return (
    <div className="how">
      <Logo />
      <h2>Nasıl oynanır?</h2>
      <ol>
        <li><b>Takımını seç.</b> 🥩 Pastırma, 🥟 Mantı, 🏔️ Erciyes ya da 🫓 Yağlama. Bir turda takım değiştiremezsin.</li>
        <li><b>Doğ.</b> Haritada boş bir yere dokun: orada 13 piksellik bir toprağın olur.</li>
        <li><b>🌍 Yayıl.</b> Etrafındaki boş yerleri al. Sadece kendi toprağına bitişik yerleri alabilirsin.</li>
        <li><b>⚔️ Saldır.</b> Sınırındaki rakip renge dokun: askerlerin sınırdan hedefe doğru ilerler. Boş piksel 1, Erciyes 2,54, diğer rakipler 2 asker.</li>
        <li><b>Asker 🪖</b> Temel kapasite 40, üretim saniyede 4 asker. Toprağın büyüdükçe depo ve dolum hızı artar. − ve + ile ne kadarını göndereceğini seç.</li>
        <li><b>🚩 Hedefler.</b> Her 45 saniyede bir ilçe ya da simge nokta hedef olur; 30 saniye sonunda onu tutan takım bonus alır.</li>
        {TEAMS.map(t => <li key={t.id}><b style={{color:t.glow}}>{t.name}</b> · {PASSIVES[t.id].text}</li>)}
        <li><b>Bireysel puan</b> · Boş piksel +1, rakip piksel +2, ilçeyi kazandıran hamle +10. Doğma ücretsiz ve puansız.</li>
        <li><b>Takım puanı:</b> piksel başına 1, ilçe hakimiyeti +40 (ilçenin en az %25’i ve tek başına liderlik), simge noktalar ve hedef bonusları.</li>
        <li><b>Basılı tut 📍:</b> takım arkadaşlarına "buraya gel" sinyali. Sürükle: kaydır, iki parmak: yakınlaştır.</li>
      </ol>
      <p className="muted">Cüzdan kurmana gerek yok: tarayıcında geçici bir cüzdan açılır, gas otomatik gelir.</p>
      <a className="btn" href="#/">Oyna →</a>
    </div>
  );
}
