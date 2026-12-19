// Kontratı deploy eder. Lokal ağda web/.env.local dosyasını da yazar.
//   npx hardhat run scripts/deploy.ts --network localhost|monad
import hre from "hardhat";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

async function main() {
  const map = JSON.parse(readFileSync(join(__dirname, "../map.json"), "utf8")) as { mask: string[]; bases: number[] };
  const pw = await hre.viem.deployContract("PixelWar", [map.mask.map((h) => BigInt(h)) as never, map.bases as never]);
  const pub = await hre.viem.getPublicClient();
  const chainId = await pub.getChainId();
  console.log(`PixelWar: ${pw.address} (chain ${chainId})`);

  if (hre.network.name === "localhost") {
    // Hardhat'in herkesçe bilinen 0 numaralı test hesabı: sadece lokal zincir için
    const env = [
      `VITE_PIXELWAR_ADDRESS=${pw.address}`,
      `VITE_RPC_URL=http://127.0.0.1:8545`,
      `VITE_CHAIN_ID=${chainId}`,
      `SPONSOR_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80`,
      `FUND_AMOUNT=1`,
    ].join("\n");
    writeFileSync(join(__dirname, "../../web/.env.local"), env + "\n");
    console.log("web/.env.local yazıldı");
  } else {
    console.log(`Vercel ortam değişkeni: VITE_PIXELWAR_ADDRESS=${pw.address}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
