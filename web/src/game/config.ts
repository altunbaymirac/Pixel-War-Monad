import type { Engine } from "./engine";
import { SimEngine } from "./simEngine";

const env = import.meta.env;

export const CHAIN = {
  address: (env.VITE_PIXELWAR_ADDRESS as `0x${string}` | undefined) || undefined,
  rpc: env.DEV && env.VITE_CHAIN_ID === "31337" && env.VITE_RPC_URL === "http://127.0.0.1:8545" ? location.origin + "/local-rpc" : (env.VITE_RPC_URL as string | undefined) || "https://testnet-rpc.monad.xyz",
  chainId: Number(env.VITE_CHAIN_ID || 10143),
  explorer: (env.VITE_EXPLORER as string | undefined) || "https://testnet.monadexplorer.com",
};

/** Salonda herkes aynı IP'den gelir: bir RPC sınıra takılırsa sıradakine geç */
// Her oyuncu sırayı karışık alır: salondaki yük tek bir RPC'ye yığılmaz
export const RPCS: string[] = CHAIN.chainId === 10143
  ? [...new Set([CHAIN.rpc, "https://rpc-testnet.monadinfra.com", "https://rpc.ankr.com/monad_testnet", "https://monad-testnet.drpc.org"])]
      .map((u) => [Math.random(), u] as const).sort((x, y) => x[0] - y[0]).map(([, u]) => u)
  : [CHAIN.rpc];

/** ?mode=sim|chain ile zorlanabilir; kontrat adresi yoksa simülasyon */
export async function createEngine(): Promise<Engine> {
  const mode = new URLSearchParams(location.search).get("mode");
  if (mode !== "sim" && CHAIN.address) {
    const { ChainEngine } = await import("./chainEngine");
    return new ChainEngine();
  }
  return new SimEngine();
}
