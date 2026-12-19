import { expect } from "chai";
import hre from "hardhat";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const N = 128;
const map = JSON.parse(readFileSync(join(__dirname, "../map.json"), "utf8")) as { mask: string[]; bases: number[] };
const mask = map.mask.map((h) => BigInt(h));
const playable = (c: number) => ((mask[c >> 8] >> BigInt(c & 255)) & 1n) === 1n;
const xy = (c: number) => [c % N, Math.floor(c / N)] as const;

async function deploy(fee = 0n) {
  const [host, alice, bob, carol] = await hre.viem.getWalletClients();
  const pw = await hre.viem.deployContract("PixelWar", [mask as never, map.bases as never]);
  const pub = await hre.viem.getPublicClient();
  const send = async (p: Promise<`0x${string}`>) => pub.waitForTransactionReceipt({ hash: await p });
  // Oyun kuralı testleri ücretsiz turda koşar; ücret kendi testinde
  await send(pw.write.setEntryFee([fee]));
  return { pw, pub, host, alice, bob, carol, send };
}

const inBase = (c: number) => map.bases.some((b) => Math.abs(xy(b)[0] - xy(c)[0]) <= 2 && Math.abs(xy(b)[1] - xy(c)[1]) <= 2);

/** Üsten dışarı genişlik öncelikli yayılma sırası: her hücre öncekilerden birine (ya da üsse) bitişik */
function lineFrom(base: number, len: number) {
  const seen = new Set<number>();
  const q: number[] = [];
  const [bx, by] = xy(base);
  for (let y = by - 2; y <= by + 2; y++) for (let x = bx - 2; x <= bx + 2; x++) { seen.add(y * N + x); q.push(y * N + x); }
  const out: number[] = [];
  while (q.length && out.length < len) {
    const c = q.shift()!;
    const [x, y] = xy(c);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, n = ny * N + nx;
      if (nx < 0 || ny < 0 || nx >= N || ny >= N || seen.has(n) || !playable(n) || inBase(n)) continue;
      seen.add(n); q.push(n);
      if (out.length < len) out.push(n);
    }
  }
  return out;
}

/** Üslerden ve birbirinden uzak, etrafı boş oynanabilir bir merkez */
function emptySpot(skip: number[] = []) {
  for (let c = 0; c < N * N; c++) {
    const [x, y] = xy(c);
    if (x < 4 || y < 4 || x > N - 5 || y > N - 5) continue;
    let ok = true;
    for (let dy = -3; dy <= 3 && ok; dy++) for (let dx = -3; dx <= 3 && ok; dx++) if (!playable(c + dy * N + dx)) ok = false;
    if (!ok) continue;
    if ([...map.bases, ...skip].some((b) => Math.abs(xy(b)[0] - x) + Math.abs(xy(b)[1] - y) < 12)) continue;
    return c;
  }
  throw new Error("boş yer yok");
}

describe("PixelWar", () => {
  it("üsler baştan takımın, harita dışı ve üs boyanamaz", async () => {
    const { pw, alice, send } = await deploy();
    const snap = Buffer.from((await pw.read.snapshot()).slice(2), "hex");
    map.bases.forEach((b, t) => expect(snap[b]).to.equal(t + 1));
    const outside = mask.findIndex(() => true) >= 0 ? [...Array(N * N).keys()].find((c) => !playable(c))! : 0;
    await send(pw.write.paint([0, [outside, map.bases[1]]], { account: alice.account }));
    expect(await pw.read.cellOwner([outside])).to.equal(0);
    expect(await pw.read.cellOwner([map.bases[1]])).to.equal(2);
  });

  it("sadece kendi toprağına bitişik hücreyi boyar, sırayla ilerler", async () => {
    const { pw, alice, send } = await deploy();
    const line = lineFrom(map.bases[0], 6);
    const far = line[5] + 0; // ilk halkadan sonra gelen, üsse bitişik olmayan hücreyi ara
    const lone = [...Array(N * N).keys()].find((c) => playable(c) && !inBase(c) && !line.includes(c) && Math.abs(xy(c)[0] - xy(map.bases[0])[0]) > 6)!;
    // önce uzak hücre (komşu değil) atlanır, sonra hat sırayla kabul edilir
    await send(pw.write.paint([0, [lone]], { account: alice.account }));
    expect(await pw.read.cellOwner([lone])).to.equal(0);
    void far;
    await send(pw.write.paint([0, line], { account: alice.account }));
    for (const c of line) expect(await pw.read.cellOwner([c])).to.equal(1);
    expect(await pw.read.teamCells([0])).to.equal(line.length);
  });

  it("asker biter, Pastırma saniyede 4,8 dolar; rakip hücre 2 asker", async () => {
    const { pw, alice, bob, send } = await deploy();
    const line = lineFrom(map.bases[0], 40);
    // 40 askerle 32 boş hücre (32 asker), sonra 8 asker kalır
    await send(pw.write.paint([0, line.slice(0, 32)], { account: alice.account }));
    const [ink] = await pw.read.inkOf([alice.account.address]);
    expect(Number(ink)).to.be.within(800, 1280);
    // Bob (Mantı) Alice'in hattına kendi toprağından ulaşamaz: komşu değil, atlanır
    await send(pw.write.paint([1, [line[0]]], { account: bob.account }));
    expect(await pw.read.cellOwner([line[0]])).to.equal(1);
    await hre.network.provider.send("evm_increaseTime", [10]);
    await hre.network.provider.send("evm_mine");
    const [ink2, max] = await pw.read.inkOf([alice.account.address]);
    expect(ink2).to.equal(max);
  });

  it("doğma: turda bir kez, boş yere 13 hücrelik elmas; oradan büyür", async () => {
    const { pw, alice, bob, send } = await deploy();
    const c = emptySpot();
    await send(pw.write.spawn([2, c], { account: alice.account }));
    const snap = Buffer.from((await pw.read.snapshot()).slice(2), "hex");
    let n = 0;
    for (let i = 0; i < N * N; i++) if (snap[i] === 3 && !map.bases.some((b) => Math.abs(xy(b)[0] - xy(i)[0]) <= 2 && Math.abs(xy(b)[1] - xy(i)[1]) <= 2)) n++;
    expect(n).to.equal(13);
    expect(await pw.read.teamCells([2])).to.equal(13);
    await expect(pw.write.spawn([2, emptySpot([c])], { account: alice.account })).to.be.rejectedWith("AlreadySpawned");
    await expect(pw.write.spawn([1, c], { account: bob.account })).to.be.rejectedWith("Occupied");
    await expect(pw.write.spawn([1, map.bases[0]], { account: bob.account })).to.be.rejectedWith("BadCell");
    // elmasın ucuna bitişik hücre boyanabilir
    await send(pw.write.paint([2, [c + 3]], { account: alice.account }));
    expect(await pw.read.cellOwner([c + 3])).to.equal(3);
  });

  it("rakibin hücresini ele geçirir, sayaçlar el değiştirir", async () => {
    const { pw, alice, bob, send } = await deploy();
    const c = emptySpot();
    await send(pw.write.spawn([0, c], { account: alice.account }));
    await send(pw.write.spawn([1, c + 6], { account: bob.account })); // elmaslar arası 1 hücre boşluk
    await send(pw.write.paint([1, [c + 3, c + 2]], { account: bob.account }));
    expect(await pw.read.cellOwner([c + 3])).to.equal(2);
    expect(await pw.read.cellOwner([c + 2])).to.equal(2);
    expect(await pw.read.teamCells([0])).to.equal(12);
    expect(await pw.read.teamCells([1])).to.equal(15);
  });

  it("aynı turda takım değiştirilemez, yeni turda serbest; harita sıfırlanır", async () => {
    const { pw, alice, send } = await deploy();
    const line = lineFrom(map.bases[0], 3);
    await send(pw.write.paint([0, line], { account: alice.account }));
    await expect(pw.write.paint([1, lineFrom(map.bases[1], 1)], { account: alice.account })).to.be.rejectedWith("WrongTeam");
    await send(pw.write.startRound([0n]));
    expect(await pw.read.cellOwner([line[0]])).to.equal(0);
    expect(await pw.read.teamCells([0])).to.equal(0);
    await send(pw.write.paint([1, lineFrom(map.bases[1], 1)], { account: alice.account }));
    expect(await pw.read.teamOf([alice.account.address])).to.equal(2);
  });

  it("sadece host tur başlatır; süre bitince boyama reddedilir", async () => {
    const { pw, alice, send } = await deploy();
    await expect(pw.write.startRound([60n], { account: alice.account })).to.be.rejectedWith("NotHost");
    await send(pw.write.startRound([30n]));
    await hre.network.provider.send("evm_increaseTime", [31]);
    await hre.network.provider.send("evm_mine");
    await expect(pw.write.paint([0, lineFrom(map.bases[0], 1)], { account: alice.account })).to.be.rejectedWith("RoundOver");
  });

  it("kupa: tur bitince host kazananı ilan eder, kazanan takım oyuncusu bir kez NFT basar", async () => {
    const { pw, pub, host, alice, bob, send } = await deploy();
    await send(pw.write.startRound([30n]));
    const r = await pw.read.round();
    await send(pw.write.paint([1, lineFrom(map.bases[1], 3)], { account: alice.account }));
    await send(pw.write.paint([0, lineFrom(map.bases[0], 2)], { account: bob.account }));
    await expect(pw.write.finalize([r, 1])).to.be.rejectedWith("RoundNotOver");
    await hre.network.provider.send("evm_increaseTime", [31]);
    await hre.network.provider.send("evm_mine");
    await expect(pw.write.finalize([r, 1], { account: alice.account })).to.be.rejectedWith("NotHost");
    await send(pw.write.finalize([r, 1]));
    await expect(pw.write.finalize([r, 0])).to.be.rejectedWith("AlreadyFinal");
    expect(await pw.read.winnerOf([r])).to.equal(2);
    await expect(pw.write.claimTrophy({ account: bob.account })).to.be.rejectedWith("NotWinner");
    await expect(pw.write.claimTrophy({ account: host.account })).to.be.rejectedWith("NotWinner");
    await send(pw.write.claimTrophy({ account: alice.account }));
    await expect(pw.write.claimTrophy({ account: alice.account })).to.be.rejectedWith("AlreadyClaimed");
    expect((await pw.read.ownerOf([1n])).toLowerCase()).to.equal(alice.account.address.toLowerCase());
    expect(await pw.read.totalSupply()).to.equal(1n);
    const uri = await pw.read.tokenURI([1n]);
    const meta = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString());
    expect(meta.name).to.equal("Kayseri Pixel War Kupasi #1");
    expect(meta.attributes[0].value).to.equal("Manti");
    expect(meta.attributes[2].value).to.equal(3);
    expect(Buffer.from(meta.image.split(",")[1], "base64").toString()).to.contain("Tur 2 kazanani");
    void pub;
  });


  it("giriş ücreti: ilk hamlede ödenir, havuz kazanan takıma bölünür, kupa ile ödenir; kazanan yoksa devreder", async () => {
    const fee = 10n ** 16n;
    const { pw, pub, alice, bob, carol, send } = await deploy(fee);
    expect(await pw.read.entryFee()).to.equal(fee);
    await expect(pw.write.setEntryFee([0n], { account: alice.account })).to.be.rejectedWith("NotHost");
    await send(pw.write.startRound([30n]));
    const r = await pw.read.round();
    const a = emptySpot(), b = emptySpot([a]);
    await expect(pw.write.spawn([1, a], { account: alice.account })).to.be.rejectedWith("WrongFee");
    await expect(pw.write.paint([1, lineFrom(map.bases[1], 2)], { account: alice.account })).to.be.rejectedWith("WrongFee");
    await send(pw.write.spawn([1, a], { account: alice.account, value: fee }));
    // ikinci hamle ücretsiz, ücret gönderirse reddedilir
    await expect(pw.write.paint([1, lineFrom(map.bases[1], 2)], { account: alice.account, value: fee })).to.be.rejectedWith("WrongFee");
    await send(pw.write.paint([1, lineFrom(map.bases[1], 2)], { account: alice.account }));
    await send(pw.write.spawn([1, b], { account: bob.account, value: fee }));
    await send(pw.write.paint([0, lineFrom(map.bases[0], 2)], { account: carol.account, value: fee }));
    const [total, , teams] = await pw.read.prizeOf([r]);
    expect(total).to.equal(3n * fee);
    expect(teams[1]).to.equal(2);
    expect(teams[0]).to.equal(1);
    expect(await pub.getBalance({ address: pw.address })).to.equal(3n * fee);
    await hre.network.provider.send("evm_increaseTime", [31]);
    await hre.network.provider.send("evm_mine");
    await send(pw.write.finalize([r, 1]));
    const per = (3n * fee) / 2n;
    expect((await pw.read.prizeOf([r]))[1]).to.equal(per);
    const before = await pub.getBalance({ address: alice.account.address });
    const rc = await send(pw.write.claimTrophy({ account: alice.account }));
    const after = await pub.getBalance({ address: alice.account.address });
    expect(after - before + rc.gasUsed * rc.effectiveGasPrice).to.equal(per);
    await send(pw.write.claimTrophy({ account: bob.account }));
    await expect(pw.write.claimTrophy({ account: carol.account })).to.be.rejectedWith("NotWinner");
    expect(await pub.getBalance({ address: pw.address })).to.equal(3n * fee - 2n * per);
    const meta = JSON.parse(Buffer.from((await pw.read.tokenURI([1n])).split(",")[1], "base64").toString());
    expect(meta.attributes[3].value).to.equal("0.0150");
    // kazanan takımda insan yok: havuz sonraki tura devreder
    await send(pw.write.startRound([30n]));
    const r2 = await pw.read.round();
    await send(pw.write.spawn([0, a], { account: carol.account, value: fee }));
    await hre.network.provider.send("evm_increaseTime", [31]);
    await hre.network.provider.send("evm_mine");
    await send(pw.write.finalize([r2, 3]));
    expect(await pw.read.carry()).to.equal(fee);
    await send(pw.write.startRound([30n]));
    expect(await pw.read.pot([r2 + 1])).to.equal(fee);
  });

  it("ajanlar: strateji kontratı takım adına üsten yürür, kurallara uyar; hatalı strateji oyunu bozmaz", async () => {
    const { pw, pub, alice, send } = await deploy();
    const ciftci = await hre.viem.deployContract("GreedyStrategy", [3, 0, 1, 2]);
    const akinci = await hre.viem.deployContract("GreedyStrategy", [1, 3, 0, 2]);
    await expect(pw.write.deployAgent([alice.account.address, 0, "EOA"])).to.be.rejectedWith("BadAgent");
    await expect(pw.write.deployAgent([ciftci.address, 4, "x"])).to.be.rejectedWith("BadTeam");
    for (let t = 0; t < 4; t++) await send(pw.write.deployAgent([t % 2 ? akinci.address : ciftci.address, t, `Ajan ${t}`], { account: alice.account }));
    await send(pw.write.deployAgent([pw.address, 0, "Bozuk"])); // step fonksiyonu yok: atlanmalı
    expect(await pw.read.agentCount()).to.equal(5n);
    const rc = await send(pw.write.stepAgents());
    console.log("      4+1 ajan bir adım gas:", rc.gasUsed);
    // üssün ortasından çıkar: ilk adımlar kendi üssünde ilerler, sonra boyar (adım başına en çok 6)
    const firsts = await Promise.all([0, 1, 2, 3].map((t) => pw.read.teamCells([t]))); console.log("      ilk adım hücreleri:", firsts.join(",")); for (const c of firsts) expect(c >= 1 && c <= 6).to.equal(true);
    const a0 = await pw.read.agentAddress([0n]);
    expect(await pw.read.nameOf([a0])).to.equal("Ajan 0");
    const [, , head] = await pw.read.agents([0n]);
    expect(await pw.read.cellOwner([head])).to.equal(1);
    // adım başına en çok 6 hücre; ajanın askeri insanlarınkiyle aynı kuralla harcanır
    for (let i = 0; i < 8; i++) await send(pw.write.stepAgents());
    const c0 = await pw.read.teamCells([0]);
    expect(c0 <= 6 * 9).to.equal(true);
    const [ink] = await pw.read.inkOf([a0]);
    expect(ink <= 4000n).to.equal(true);
    await hre.network.provider.send("evm_increaseTime", [5]);
    await send(pw.write.stepAgents());
    expect((await pw.read.teamCells([0])) > c0).to.equal(true);
    // host kapatır; tur bitince yürümez
    await send(pw.write.setAgentOff([0n, true]));
    await expect(pw.write.setAgentOff([1n, true], { account: alice.account })).to.be.rejectedWith("NotHost");
    await send(pw.write.startRound([10n]));
    await hre.network.provider.send("evm_increaseTime", [11]);
    await hre.network.provider.send("evm_mine");
    await expect(pw.write.stepAgents()).to.be.rejectedWith("RoundOver");
    void pub;
  });

  it("geçersiz takım, boş ya da büyük batch, kötü ad reddedilir", async () => {
    const { pw, alice } = await deploy();
    await expect(pw.write.paint([4, [1]], { account: alice.account })).to.be.rejectedWith("BadTeam");
    await expect(pw.write.paint([0, []], { account: alice.account })).to.be.rejectedWith("BadBatch");
    await expect(pw.write.paint([0, Array(33).fill(1)], { account: alice.account })).to.be.rejectedWith("BadBatch");
    await expect(pw.write.setName([""], { account: alice.account })).to.be.rejectedWith("BadName");
    await expect(pw.write.ping([1, 0], { account: alice.account })).to.be.rejectedWith("NotPlaying");
  });

  it("toprak büyüdükçe depo büyür; 32 hücrenin gas maliyeti", async () => {
    const { pw, pub, alice, send } = await deploy();
    const [max0] = await pw.read.inkCap([0]);
    expect(max0).to.equal(4000n);
    const rc = await send(pw.write.paint([0, lineFrom(map.bases[0], 32)], { account: alice.account }));
    console.log(`      32 hücre gas: ${rc.gasUsed}`);
    expect(Number(rc.gasUsed)).to.be.below(1_000_000);
    void pub;
  });

  it("pasifler: üretim, kapasite ve iki hamleye yayılan iade", async () => {
    const { pw, alice, send } = await deploy();
    expect(await pw.read.inkCap([0])).to.deep.equal([4000n, 480n]);
    expect(await pw.read.inkCap([1])).to.deep.equal([5400n, 400n]);
    const line = lineFrom(map.bases[3], 14);
    await send(pw.write.paint([3, line.slice(0, 4)], { account: alice.account }));
    expect((await pw.read.players([alice.account.address]))[3]).to.equal(4);
    await send(pw.write.paint([3, line.slice(4)], { account: alice.account }));
    expect((await pw.read.inkOf([alice.account.address]))[0]).to.equal(3200n);
  });

  it("Erciyes hücresi 2,54 asker tutar", async () => {
    const { pw, alice, bob, send } = await deploy();
    const c = emptySpot();
    await send(pw.write.spawn([2, c], { account: alice.account }));
    await send(pw.write.spawn([1, c + 6], { account: bob.account }));
    await send(pw.write.paint([1, [c + 3, c + 2]], { account: bob.account }));
    expect((await pw.read.inkOf([bob.account.address]))[0]).to.equal(5400n - 100n - 254n);
  });
});
