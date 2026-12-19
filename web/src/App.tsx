import { useEffect, useState } from "react";
import type { Engine } from "./game/engine";
import { createEngine } from "./game/config";
import { EngineCtx, useHash } from "./ui/hooks";
import { HowTo, Landing } from "./ui/Landing";
import { Play } from "./ui/Play";
import { Screen } from "./ui/Screen";
import { Agents } from "./ui/Agents";
import { Logo } from "./ui/parts";

// StrictMode iki kez çağırsa da tek motor
let boot: Promise<Engine> | null = null;
const getEngine = () => (boot ??= createEngine().then(async (e) => { await e.start(); return e; }));

export default function App() {
  const [engine, setEngine] = useState<Engine | null>(null);
  const [err, setErr] = useState("");
  const route = useHash();
  useEffect(() => { getEngine().then(setEngine, (e: Error) => setErr(e.message)); }, []);

  if (!engine) {
    return (
      <div className="boot">
        <Logo size="lg" />
        {err ? <div className="error">Bağlanılamadı: {err}<br /><a href="?mode=sim">Simülasyonda oyna →</a></div> : <div className="muted">Monad'a bağlanılıyor…</div>}
      </div>
    );
  }
  return (
    <EngineCtx.Provider value={engine}>
      {route.startsWith("/play") ? <Play /> : route.startsWith("/screen") ? <Screen /> : route.startsWith("/how") ? <HowTo /> : route.startsWith("/agents") ? <Agents /> : <Landing />}
    </EngineCtx.Provider>
  );
}
