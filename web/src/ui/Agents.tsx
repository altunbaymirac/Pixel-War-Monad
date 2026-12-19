import { useState } from "react";
import { TEAMS } from "../game/teams";
import { CHAIN } from "../game/config";
import { Logo } from "./parts";
import { useEngine, useStore } from "./hooks";

const SAMPLE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IAgentStrategy {
  // around[d]: 0 boş, 1-4 takım+1, 254 rakip üs, 255 harita dışı
  // yön: 0 yukarı, 1 sağ, 2 aşağı, 3 sol, 4+ dur
  function step(uint16 head, uint8 team, uint8[4] calldata around,
                uint8 lastDir, uint256 seed) external view returns (uint8);
}

/// Rakip gördüğü an saldırır, yoksa boş yere ilerler
contract Akinci is IAgentStrategy {
  function step(uint16, uint8 team, uint8[4] calldata a, uint8, uint256 seed)
    external pure returns (uint8 best)
  {
    best = 4; uint256 top;
    for (uint8 d = 0; d < 4; d++) {
      if (a[d] >= 254) continue;
      uint256 s = a[d] == 0 ? 2 : a[d] == team + 1 ? 1 : 3;
      s = s * 16 + ((seed >> (d * 8)) & 15);
      if (s > top) { top = s; best = d; }
    }
  }
}`;

const PRESETS: { key: string; icon: string; name: string; desc: string; w: [number, number, number, number] }[] = [
  { key: "akinci", icon: "⚔️", name: "Akıncı", desc: "Rakip gördüğü an saldırır", w: [1, 3, 0, 1] },
  { key: "ciftci", icon: "🌾", name: "Çiftçi", desc: "Boş toprak toplar, kavgadan kaçar", w: [3, 0, 1, 2] },
  { key: "kartal", icon: "🦅", name: "Kartal", desc: "Dümdüz uzaklara uçar", w: [2, 1, 0, 3] },
  { key: "kusatmaci", icon: "🛡️", name: "Kuşatmacı", desc: "Sınırı yalayarak yayılır", w: [2, 2, 0, 1] },
];

/** Ajan savaşı: karakter seç, tek dokunuşla sahaya sür (ya da kendi kodunu yaz) */
export function Agents() {
  const store = useStore();
  const engine = useEngine();
  const [preset, setPreset] = useState(PRESETS[0]);
  const [w, setW] = useState<[number, number, number, number]>(PRESETS[0].w);
  const [team, setTeam] = useState(engine.team ?? store.lockedTeam ?? 0);
  const [name, setName] = useState(`🤖 ${PRESETS[0].name}`);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [addr, setAddr] = useState("");
  const locked = store.lockedTeam;
  const pick = (p: (typeof PRESETS)[number]) => { setPreset(p); setW(p.w); setName(`🤖 ${p.name}`); };
  const slide = (i: number, v: number) => setW((old) => { const n = [...old] as [number, number, number, number]; n[i] = v; return n; });
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg("");
    try { await fn(); setMsg("✅ Ajanın sahada! Tur sürerken projeksiyonda yürümeye başlar."); setAddr(""); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  const full = store.agents.length >= 12;
  return (
    <div className="howto agents-page">
      <Logo />
      <h2>🤖 Ajan savaşı</h2>
      <p>Telefonundan bir <b>ajan</b> kur: takımın için kendi başına savaşan küçük bir kontrat. Karakterini seç, tek dokunuşla zincire yüklenir; tur boyunca üssünden yola çıkıp insanlarla aynı kurallarla toprak alır.</p>

      {engine.kind === "sim" ? <p className="muted">Ajanlar sadece Monad modunda çalışır.</p> : (
        <div className="agent-form">
          <div className="presets">
            {PRESETS.map((p) => (
              <button key={p.key} className={preset.key === p.key ? "on" : ""} onClick={() => pick(p)}>
                <span className="pi">{p.icon}</span><b>{p.name}</b><small>{p.desc}</small>
              </button>
            ))}
          </div>
          <div className="sliders">
            {([["🌍 Boş toprak", 0], ["⚔️ Saldırı", 1], ["➡️ İleri gitme", 3]] as const).map(([label, i]) => (
              <label key={i}><span>{label}</span><input type="range" min={0} max={3} value={w[i]} onChange={(e) => slide(i, Number(e.target.value))} /><b>{w[i]}</b></label>
            ))}
          </div>
          <div className="agent-teams">
            {TEAMS.map((t) => (
              <button key={t.id} disabled={locked !== null && locked !== t.id} className={team === t.id ? "on" : ""} style={{ "--c": t.color } as React.CSSProperties} onClick={() => setTeam(t.id)}>{t.emoji} {t.name}</button>
            ))}
          </div>
          <input placeholder="Ajan adı" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="primary big" disabled={busy || full} onClick={() => run(() => engine.createAgent(w, team, name.trim() || `🤖 ${preset.name}`, setMsg))}>
            {full ? "Sahada yer yok (12/12)" : busy ? "Kuruluyor…" : "🤖 Ajanımı sahaya sür"}
          </button>
          {msg && <small className="agent-msg">{msg}</small>}
        </div>
      )}

      <h3>Sahadaki ajanlar ({store.agents.length}/12)</h3>
      <AgentList />

      <details className="advanced">
        <summary>👩‍💻 Kendi stratejini kodla (ileri seviye)</summary>
        <p>Bu arayüzü uygulayan bir kontrat yaz, Monad testnet'e deploy et (Remix yeter), adresini aşağıya yapıştır.</p>
        <pre className="code">{SAMPLE}</pre>
        {engine.kind !== "sim" && (
          <div className="agent-form">
            <input placeholder="Strateji kontratı adresi 0x…" value={addr} onChange={(e) => setAddr(e.target.value)} />
            <button className="primary" disabled={busy || !addr || full} onClick={() => run(() => engine.deployAgent(addr.trim(), team, name.trim()))}>Kontratımı ajan yap</button>
          </div>
        )}
      </details>
      <p className="muted">Kontrat: <a href={`${CHAIN.explorer}/address/${CHAIN.address}`} target="_blank" rel="noreferrer">{CHAIN.address?.slice(0, 10)}…</a> · <a href="#/">← Oyuna dön</a></p>
    </div>
  );
}

export function AgentList({ compact = false }: { compact?: boolean }) {
  const store = useStore();
  if (!store.agents.length) return <div className="muted">Henüz ajan yok</div>;
  return (
    <div className={`agent-list${compact ? " compact" : ""}`}>
      {store.agents.map((a) => {
        const t = TEAMS[a.team];
        const n = a.address ? store.painted.get(a.address.toLowerCase()) ?? 0 : 0;
        return (
          <div key={a.id} className="agent-row" style={{ "--c": t.color } as React.CSSProperties}>
            <i />
            <span className="ar-name">{a.name}</span>
            <span className="ar-cells">{n ? `+${n}` : "—"}</span>
          </div>
        );
      })}
    </div>
  );
}
