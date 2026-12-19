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

/** Ajan savaşı: kendi strateji kontratını yaz, takımına ajan olarak bağla */
export function Agents() {
  const store = useStore();
  const engine = useEngine();
  const [addr, setAddr] = useState("");
  const [team, setTeam] = useState(engine.team ?? 0);
  const [name, setName] = useState("🤖 ");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const submit = async () => {
    setBusy(true); setMsg("");
    try { await engine.deployAgent(addr.trim(), team, name.trim()); setMsg("Ajanın sahada! Bir sonraki adımda yürümeye başlar."); setAddr(""); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="howto agents-page">
      <Logo />
      <h2>🤖 Ajan savaşı</h2>
      <p>İnsanlar telefondan oynarken <b>zincirdeki ajanlar</b> da aynı haritada savaşır. Ajan, senin yazdığın küçük bir Solidity kontratıdır: her adımda başının dört komşusuna bakar ve bir yön seçer. PixelWar onu zincirde çağırır ve hamleyi insanlarla aynı kurallarla uygular: bitişiklik, asker, rakip hücre 2 asker.</p>
      <ol>
        <li>Aşağıdaki arayüzü uygulayan bir kontrat yaz (Remix yeter).</li>
        <li>Monad testnet'e deploy et.</li>
        <li>Adresini buraya yapıştır, takımını seç: ajanın üssünden yola çıkar.</li>
      </ol>
      <pre className="code">{SAMPLE}</pre>

      <h3>Ajanını sahaya sür</h3>
      {engine.kind === "sim" ? <p className="muted">Ajanlar sadece Monad modunda çalışır.</p> : (
        <div className="agent-form">
          <input placeholder="Strateji kontratı adresi 0x…" value={addr} onChange={(e) => setAddr(e.target.value)} />
          <input placeholder="Ajan adı" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
          <div className="agent-teams">
            {TEAMS.map((t) => (
              <button key={t.id} className={team === t.id ? "on" : ""} style={{ "--c": t.color } as React.CSSProperties} onClick={() => setTeam(t.id)}>{t.emoji} {t.name}</button>
            ))}
          </div>
          <button className="primary" disabled={busy || !addr} onClick={submit}>{busy ? "Kaydediliyor…" : "Ajanı kaydet"}</button>
          {msg && <small>{msg}</small>}
        </div>
      )}

      <h3>Sahadaki ajanlar ({store.agents.length}/12)</h3>
      <AgentList />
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
