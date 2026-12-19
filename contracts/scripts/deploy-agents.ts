// Örnek strateji kontratlarını deploy eder ve her takıma bir ajan bağlar.
//   PIXELWAR=0x... npx hardhat run scripts/deploy-agents.ts --network monad|localhost
import hre from "hardhat";

const AGENTS: { team: number; name: string; w: [number, number, number, number] }[] = [
  // ağırlıklar: [boş, rakip, kendi, ileri]
  { team: 0, name: "🤖 Akıncı", w: [1, 3, 0, 1] }, // rakip gördüğü an saldırır
  { team: 1, name: "🤖 Çiftçi", w: [3, 0, 1, 2] }, // boş toprak toplar, kavgadan kaçar
  { team: 2, name: "🤖 Kartal", w: [2, 1, 0, 3] }, // dümdüz uzağa uçar
  { team: 3, name: "🤖 Kuşatmacı", w: [2, 2, 0, 1] }, // sınırı yalayarak yayılır
];

async function main() {
  const address = process.env.PIXELWAR as `0x${string}`;
  if (!address) throw new Error("PIXELWAR ortam değişkeni gerekli");
  const pw = await hre.viem.getContractAt("PixelWar", address);
  const pub = await hre.viem.getPublicClient();
  for (const a of AGENTS) {
    const s = await hre.viem.deployContract("GreedyStrategy", a.w);
    const hash = await pw.write.deployAgent([s.address, a.team, a.name]);
    await pub.waitForTransactionReceipt({ hash });
    console.log(`${a.name} (takım ${a.team}): strateji ${s.address}`);
  }
  console.log("ajan sayısı:", await pw.read.agentCount());
}

main().catch((e) => { console.error(e); process.exit(1); });
