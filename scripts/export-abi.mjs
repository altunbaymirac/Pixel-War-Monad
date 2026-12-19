// Derlenen kontratın ABI'sini istemciye aktarır.
//   cd contracts && npx hardhat compile && cd .. && node scripts/export-abi.mjs
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const art = JSON.parse(readFileSync(new URL("contracts/artifacts/contracts/PixelWar.sol/PixelWar.json", root), "utf8"));
const greedy = JSON.parse(readFileSync(new URL("contracts/artifacts/contracts/agents/GreedyStrategy.sol/GreedyStrategy.json", root), "utf8"));
writeFileSync(
  new URL("web/src/game/abi.gen.ts", root),
  `// OTOMATİK ÜRETİLDİ: node scripts/export-abi.mjs\nexport const PIXELWAR_ABI = ${JSON.stringify(art.abi, null, 2)} as const;\n` +
    `\n/** Kodsuz ajan kurucu: telefon bu strateji kontratını ağırlıklarla deploy eder */\nexport const GREEDY_ABI = ${JSON.stringify(greedy.abi)} as const;\nexport const GREEDY_BYTECODE = "${greedy.bytecode}" as const;\n`,
);
console.log(`ABI: ${art.abi.length} öğe`);
