/**
 * Sunucu uçları: gas dağıtıcı ve tur başlatma.
 * Hem Vite geliştirme sunucusunda hem Vercel fonksiyonu olarak çalışır.
 * Özel anahtarlar SADECE sunucu ortam değişkenlerindedir (VITE_ öneki yok, tarayıcıya gitmez).
 */
import { createPublicClient, createWalletClient, defineChain, http, isAddress, parseEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PIXELWAR_ABI } from "../src/game/abi.gen.js";

export interface ServerEnv {
  SPONSOR_PRIVATE_KEY?: string; // oyunculara gas gönderen cüzdan
  HOST_PRIVATE_KEY?: string; // tur başlatan cüzdan (boşsa sponsor)
  ADMIN_TOKEN?: string; // tur başlatma parolası
  FUND_AMOUNT?: string; // oyuncu başına MON (varsayılan 0.05)
  VITE_RPC_URL?: string;
  VITE_CHAIN_ID?: string;
  VITE_PIXELWAR_ADDRESS?: string;
}

export interface Reply { status: number; body: Record<string, unknown> }

const lastFund = new Map<string, number>();
let queue: Promise<unknown> = Promise.resolve();

/** Aynı cüzdandan giden işlemleri sıraya koy: nonce çakışmasın */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

function clients(env: ServerEnv, key: string) {
  const rpc = env.VITE_RPC_URL || "https://testnet-rpc.monad.xyz";
  const chain = defineChain({
    id: Number(env.VITE_CHAIN_ID || 10143), name: "monad",
    nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  const account = privateKeyToAccount(key.trim() as Hex);
  const transport = http(rpc);
  return { chain, account, pub: createPublicClient({ chain, transport }), wallet: createWalletClient({ chain, transport, account }) };
}

export async function fund(body: unknown, env: ServerEnv): Promise<Reply> {
  const address = (body as { address?: string } | null)?.address;
  if (!address || !isAddress(address)) return { status: 400, body: { error: "Geçersiz adres" } };
  if (!env.SPONSOR_PRIVATE_KEY) return { status: 503, body: { error: "Gas dağıtıcı kurulmadı (SPONSOR_PRIVATE_KEY)" } };
  const k = address.toLowerCase();
  if (Date.now() - (lastFund.get(k) ?? 0) < 20_000) return { status: 429, body: { error: "Biraz sonra tekrar dene" } };
  lastFund.set(k, Date.now());
  const { pub, wallet, account, chain } = clients(env, env.SPONSOR_PRIVATE_KEY);
  const amount = parseEther(env.FUND_AMOUNT || "0.05");
  return serial(async () => {
    const bal = await pub.getBalance({ address });
    if (bal >= amount / 2n) return { status: 200, body: { ok: true, skipped: true } };
    const hash = await wallet.sendTransaction({ to: address, value: amount, account, chain });
    return { status: 200, body: { ok: true, hash } };
  });
}

export async function startRound(body: unknown, env: ServerEnv): Promise<Reply> {
  const { duration, token } = (body ?? {}) as { duration?: number; token?: string };
  if (env.ADMIN_TOKEN && token !== env.ADMIN_TOKEN) return { status: 401, body: { error: "Yanlış yönetici parolası" } };
  const key = env.HOST_PRIVATE_KEY || env.SPONSOR_PRIVATE_KEY;
  if (!key || !env.VITE_PIXELWAR_ADDRESS) return { status: 503, body: { error: "Host anahtarı ya da kontrat adresi yok" } };
  const { pub, wallet, account, chain } = clients(env, key);
  const secs = BigInt(Math.max(0, Math.floor(Number(duration) || 0)));
  const hash = await serial(() => wallet.writeContract({
    address: env.VITE_PIXELWAR_ADDRESS as Hex, abi: PIXELWAR_ABI, functionName: "startRound", args: [secs], account, chain,
  }));
  await pub.waitForTransactionReceipt({ hash });
  return { status: 200, body: { ok: true, hash } };
}

/** Biten turun kazananını zincire yazar (puan zincir dışında hesaplandığı için kazananı host ilan eder) */
export async function finalizeRound(body: unknown, env: ServerEnv): Promise<Reply> {
  const { round, winner, token } = (body ?? {}) as { round?: number; winner?: number; token?: string };
  if (env.ADMIN_TOKEN && token !== env.ADMIN_TOKEN) return { status: 401, body: { error: "Yanlış yönetici parolası" } };
  const key = env.HOST_PRIVATE_KEY || env.SPONSOR_PRIVATE_KEY;
  if (!key || !env.VITE_PIXELWAR_ADDRESS) return { status: 503, body: { error: "Host anahtarı ya da kontrat adresi yok" } };
  const w = Number(winner);
  if (!Number.isInteger(w) || w < 0 || w > 3) return { status: 400, body: { error: "Geçersiz takım" } };
  const { pub, wallet, account, chain } = clients(env, key);
  const address = env.VITE_PIXELWAR_ADDRESS as Hex;
  const read = <T>(functionName: string, args: unknown[] = []) =>
    pub.readContract({ address, abi: PIXELWAR_ABI, functionName: functionName as never, args: args as never }) as Promise<T>;
  const [r, end] = await Promise.all([read<number>("round"), read<bigint>("roundEnd")]);
  if (Number(round) !== Number(r) || !end || BigInt(Math.floor(Date.now() / 1000)) < end) return { status: 409, body: { error: "Tur henüz bitmedi" } };
  if (await read<number>("winnerOf", [r])) return { status: 200, body: { ok: true, skipped: true } };
  const hash = await serial(() => wallet.writeContract({ address, abi: PIXELWAR_ABI, functionName: "finalize", args: [r, w], account, chain, gas: 110_000n }));
  await pub.waitForTransactionReceipt({ hash });
  return { status: 200, body: { ok: true, hash } };
}

let lastTick = 0;
/** Ajanları bir adım yürütür. Projeksiyon tur boyunca birkaç saniyede bir çağırır; sadece süreli turda çalışır. */
export async function tickAgents(body: unknown, env: ServerEnv): Promise<Reply> {
  const { token } = (body ?? {}) as { token?: string };
  if (env.ADMIN_TOKEN && token !== env.ADMIN_TOKEN) return { status: 401, body: { error: "Yanlış yönetici parolası" } };
  const key = env.HOST_PRIVATE_KEY || env.SPONSOR_PRIVATE_KEY;
  if (!key || !env.VITE_PIXELWAR_ADDRESS) return { status: 503, body: { error: "Host anahtarı ya da kontrat adresi yok" } };
  if (Date.now() - lastTick < 2500) return { status: 200, body: { ok: true, skipped: "erken" } };
  lastTick = Date.now();
  const { pub, wallet, account, chain } = clients(env, key);
  const address = env.VITE_PIXELWAR_ADDRESS as Hex;
  const read = <T>(functionName: string) => pub.readContract({ address, abi: PIXELWAR_ABI, functionName: functionName as never }) as Promise<T>;
  const [end, count] = await Promise.all([read<bigint>("roundEnd"), read<bigint>("agentCount")]);
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (!count) return { status: 200, body: { ok: true, skipped: "ajan yok" } };
  if (!end || now >= end - 1n) return { status: 200, body: { ok: true, skipped: "süreli tur yok" } };
  // Monad gas limitini ücretlendirir: tahmin + %30 pay (stratejiler rastgelelikle biraz farklı yol seçebilir)
  const est = await pub.estimateContractGas({ address, abi: PIXELWAR_ABI, functionName: "stepAgents", account });
  const hash = await serial(() => wallet.writeContract({ address, abi: PIXELWAR_ABI, functionName: "stepAgents", account, chain, gas: (est * 13n) / 10n }));
  return { status: 200, body: { ok: true, hash } };
}
