import type { Engine } from "./engine";
import { SimEngine } from "./simEngine";

const env = import.meta.env;

export const CHAIN = {
  address: (env.VITE_PIXELWAR_ADDRESS as `0x${string}` | undefined) || undefined,
  rpc: (env.VITE_RPC_URL as string | undefined) || "https://testnet-rpc.monad.xyz",
  chainId: Number(env.VITE_CHAIN_ID || 10143),
  explorer: (env.VITE_EXPLORER as string | undefined) || "https://testnet.monadexplorer.com",
};

/** ?mode=sim|chain ile zorlanabilir; kontrat adresi yoksa simülasyon */
export async function createEngine(): Promise<Engine> {
  const mode = new URLSearchParams(location.search).get("mode");
  if (mode !== "sim" && CHAIN.address) {
    const { ChainEngine } = await import("./chainEngine");
    return new ChainEngine();
  }
  return new SimEngine();
}
