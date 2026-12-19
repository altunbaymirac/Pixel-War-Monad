import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { Engine } from "../game/engine";

export const EngineCtx = createContext<Engine | null>(null);
export const useEngine = () => useContext(EngineCtx)!;

/** Store her değiştiğinde yeniden çiz */
export function useStore() {
  const e = useEngine();
  useSyncExternalStore((cb) => e.store.subscribe(cb), () => e.store.version);
  return e.store;
}

export function useStatus() {
  const e = useEngine();
  const [, set] = useState(0);
  useEffect(() => e.onStatus(() => set((n) => n + 1)), [e]);
  return e.status();
}

export function useNow(ms = 500) {
  const [now, set] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function useHash() {
  const [h, set] = useState(location.hash.slice(1) || "/");
  useEffect(() => {
    const f = () => set(location.hash.slice(1) || "/");
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return h;
}

export const go = (path: string) => { location.hash = path; };
export const fmtTime = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
