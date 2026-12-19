// Local fixtures only. Use funded development accounts on a disposable Hardhat network.
import hre from "hardhat";
import { readFileSync } from "node:fs";

async function main() {
  const pub = await hre.viem.getPublicClient();
  if (hre.network.name !== "localhost" || await pub.getChainId() !== 31337) throw Error("local only");
  const address = readFileSync("../web/.env.local","utf8").match(/VITE_PIXELWAR_ADDRESS=(0x\w+)/)![1];
  const game = await hre.viem.getContractAt("PixelWar", address as `0x${string}`);
  const wallets = await hre.viem.getWalletClients();
  const {mask, bases} = JSON.parse(readFileSync("map.json","utf8"));
  const used = new Set<number>();
  const allowed = (c:number) => c>=0 && c<16384 && (BigInt(mask[c>>8]) >> BigInt(c%256)) % 2n &&
    !bases.some((b:number)=> Math.abs(b%128-c%128)<=2 && Math.abs((b>>7)-(c>>7))<=2);
  for (const [i,name] of ["Yunus","Miraç","Memin","Efe","Ayşe","Arda","Zeynep","Can"].entries()) {
    const account = wallets[i+1].account;
    const team = i%4;
    await game.write.setName([name+" · Bot"],{account});
    const seed = [40*128+54,68*128+74,74*128+53,57*128+36,29*128+77,62*128+106,95*128+41,48*128+18][i];
    const queue = [seed];
    const seen = new Set(queue);
    const cells:number[]=[];
    while(queue.length && cells.length<95-i*8) {
      const c=queue.shift()!;
      if (!allowed(c) || used.has(c)) continue;
      cells.push(c); used.add(c);
      for(const n of [c-1,c+1,c-128,c+128]) if(!seen.has(n)){seen.add(n);queue.push(n);}
    }
    if (!cells.length) continue;
    await game.write.spawn([team,seed],{account});
    for(let j=0;j<cells.length;j+=24){
      await game.write.paint([team,cells.slice(j,j+24)],{account});
    }
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
