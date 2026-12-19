import type { GameStore } from "./store";

export interface EngineStatus {
  pending: number; // onay bekleyen işlem
  error: string;
  needsGas: boolean;
}

export interface PaintResult { cells: number; captures: number }

/** Arayüz motorun türünü bilmeden bununla konuşur: simülasyon ya da Monad */
export interface Engine {
  kind: "sim" | "chain";
  label: string; // ağ rozeti
  address: string;
  team: number | null;
  name: string;
  store: GameStore;
  start(): Promise<void>;
  join(team: number): Promise<void>;
  setName(name: string): void;
  spawn(center: number): Promise<PaintResult>;
  paint(cells: number[]): Promise<PaintResult>;
  ping(cell: number, kind: number): Promise<void>;
  newRound(seconds: number, token?: string): Promise<void>;
  /** biten turun kazananını ilan et: kazanan takımın oyuncuları kupa NFT'si basar */
  finalize(winner: number, token?: string): Promise<void>;
  /** strateji kontratını takıma ajan olarak bağla */
  deployAgent(strategy: string, team: number, name: string): Promise<void>;
  /** kodsuz ajan: ağırlıklarla strateji kontratını deploy et ve takıma bağla. w = [boş, rakip, kendi, ileri] */
  createAgent(w: [number, number, number, number], team: number, name: string, onStep?: (s: string) => void): Promise<void>;
  /** ajanları bir adım yürüt (projeksiyon çağırır) */
  tickAgents(token?: string): Promise<void>;
  status(): EngineStatus;
  onStatus(fn: () => void): () => void;
}

/** Oyuncuya gösterilecek ortak hata metinleri */
export const MSG = {
  noTeam: "Önce takım seç",
  locked: "Bu turda takım değiştiremezsin",
  spawned: "Bu turda zaten doğdun",
  badSpawn: "Buraya doğamazsın: boş bir yer seç",
  over: "Tur bitti",
  noInk: "Asker bitti, doluyor…",
  notAdjacent: "Sadece kendi toprağına bitişik yerleri alabilirsin",
};
