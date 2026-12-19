// Derlenen kontratın ABI'sini istemciye aktarır.
//   cd contracts && npx hardhat compile && cd .. && node scripts/export-abi.mjs
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const art = JSON.parse(readFileSync(new URL("contracts/artifacts/contracts/PixelWar.sol/PixelWar.json", root), "utf8"));
writeFileSync(
  new URL("web/src/game/abi.gen.ts", root),
  `// OTOMATİK ÜRETİLDİ: node scripts/export-abi.mjs\nexport const PIXELWAR_ABI = ${JSON.stringify(art.abi, null, 2)} as const;\n`,
);
console.log(`ABI: ${art.abi.length} öğe`);
