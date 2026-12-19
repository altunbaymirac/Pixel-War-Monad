# 🟪 Kayseri Pixel War

**Monad Blitz Kayseri · 19 Aralık 2026**

Kayseri'nin 16 ilçesi 128×128 piksellik bir haritada. Dört takım (🥩 Pastırma, 🥟 Mantı, 🏔️ Erciyes, 🫓 Yağlama) toprak için savaşır. Her hamle Monad'da gerçek bir işlemdir; salondaki büyük ekran zinciri canlı okuyup herkesi aynı haritada tutar.

> Bu depo etkinlik günü sıfırdan yazıldı. Ekip fikri ve oynanışı daha önce bir prototiple denemişti; bu koddan hiçbir dosya kopyalanmadı. Harita verisi OpenStreetMap'ten gelir (ODbL).

## Canlı

- Oyun: https://kayseri-pixel-war.vercel.app (projeksiyon: `/#/screen`)
- Kontrat (Monad testnet, chain 10143): [`0x7b4c3c15b7163e8391aeb7bfe15b4059ec89a51c`](https://testnet.monadexplorer.com/address/0x7b4c3c15b7163e8391aeb7bfe15b4059ec89a51c)

## 🤖 Ajan savaşı

İnsanlar telefondan oynarken zincirdeki ajanlar da aynı haritada savaşır. Ajan, herkesin yazabileceği küçük bir strateji kontratıdır (`IAgentStrategy`): her adımda başının dört komşusunu (boş, kendi, rakip, rakip üs, harita dışı) görür ve bir yön seçer. `deployAgent(strateji, takım, ad)` ile herkes ajanını bir takıma bağlar (en çok 12). Süreli tur boyunca projeksiyon birkaç saniyede bir `stepAgents()` çağırır; PixelWar her ajanı üssünden yürütür ve hamleyi insanlarla aynı kurallarla uygular (bitişiklik, asker, rakip hücre 2 asker). Strateji kontratı sınırlı gas ile `try/catch` içinde çağrılır: bozuk bir ajan oyunu durduramaz, host da `setAgentOff` ile kapatabilir.

Sahada dört örnek ajan var (`GreedyStrategy`, farklı ağırlıklar): 🤖 Akıncı (Pastırma, rakibe saldırır), 🤖 Çiftçi (Mantı, boş toprak toplar), 🤖 Kartal (Erciyes, dümdüz uzağa gider), 🤖 Kuşatmacı (Yağlama, sınırı yalar). Telefondan ajan kurmak kod gerektirmez: `/#/agents` sayfasında karakter seç (saldırı, boş toprak, ileri gitme ağırlıklarını kaydırıcıyla ayarla), tek dokunuşla strateji kontratın zincire yüklenir ve takımına bağlanır (~20 sn). İsteyen kendi Solidity stratejisini de bağlayabilir.

Bu, oyunu zincire muhtaç kılan kısım: ajanların kodu ve kararları zincirde çalışır, kimse sunucuda hile yapamaz; dört ajanın bir adımı tek işlemde ~1M gas eder, Monad'ın kapasitesi bunu her birkaç saniyede bir kaldırır.

## Kupa NFT'si

Süreli bir tur bitince host kazanan takımı kontrata yazar (`finalize`). Kontrat bunu sadece süresi bitmiş tura ve bir kez kabul eder. O turda kazanan takımda oynayan her oyuncunun istemcisi kupasını kendisi basar (`claimTrophy`, ERC-721). Kupanın görseli ve bilgileri (takım, tur, piksel, oyuncu sayısı) tamamen zincirde üretilir; `tokenURI` base64 JSON içinde SVG döner.

Dürüst not: puan (ilçe, simge ve canlı hedef bonusları) zincir dışında, istemcide hesaplandığı için kazananı host ilan eder. Toprak sayıları (`teamCells`) zincirdedir ve kupaya yazılır; puanın tamamını zincire taşımak bir sonraki adım.

## Giriş ücreti ve ödül havuzu

Turdaki ilk hamle (`spawn` ya da `paint`) `entryFee` kadar MON ister (varsayılan 0,01 MON, host `setEntryFee` ile değiştirir). Ücretin tamamı o turun havuzuna (`pot`) girer. Host kazananı ilan edince havuz, kazanan takımda giriş ücreti ödemiş oyuncu sayısına eşit bölünür; her oyuncu payını kupa NFT'sini basarken (`claimTrophy`) alır ve pay kupanın üzerinde yazar. Kazanan takımda insan oyuncu yoksa (ör. sadece ajanlar) havuz bir sonraki tura devreder.

Dürüst not: deneme ağında oyuncu cüzdanlarına gas ve giriş ücretini sponsor cüzdanı gönderiyor (`/api/fund`), yani bilet şimdilik sponsorlu. Ana ağda oyuncu kendi cüzdanından öder; kontrat iki durumda da aynı.

## Nasıl oynanır
1. QR'ı tara, takımını seç. Takma ad otomatik gelir, istersen değiştir.
2. **Doğ:** haritada boş bir yere dokun, orada 13 piksellik bir toprağın olur.
3. **🌍 Yayıl:** etrafındaki boş yerleri al. Sadece kendi toprağına bitişik yerleri alabilirsin.
4. **⚔️ Saldır:** sınırındaki rakip renge dokun. Askerlerin sınırdan hedefe doğru adım adım ilerler; her adım ayrı bir işlemdir.
5. **🚩 Hedefler:** her 45 saniyede bir ilçe ya da simge nokta hedef olur; 30 saniye sonunda onu tutan takım bonus alır.

İlk açılışta oyun bunları üç adımlık bir rehberle kendisi gösterir.

## Kurallar (kontrat ve istemcide birebir aynı)
| Kural | Değer |
|---|---|
| Harita | 128×128, sadece Kayseri sınırı içi oynanabilir (kontratta 64 × uint256 bit maskesi) |
| Üsler | Her takımın 5×5 ele geçirilemez üssü |
| Komşuluk | Sadece kendi toprağına 4 yönden bitişik hücre alınır |
| Asker | 40 ile başlar, saniyede 4 dolar. Boş hücre 1, rakip hücre 2 asker |
| Toprak ekonomisi | Her 50 hücre depoya +1 (en çok +80), her 500 hücre dolum hızına +1 (en çok +4) |
| Doğma | Turda bir kez, boş bir merkeze 13 hücrelik elmas (bedava) |
| Takım kilidi | Bir turda takım değiştirilemez |
| Puan | Hücre 1, ilçe hakimiyeti +40 (ilçenin ≥%25'i ve tek başına en çok), simge noktalar +20..+50, hedef bonusları |

## Klasörler
- `scripts/build-map.mjs`: OSM ilçe poligonlarını ızgaraya döker; `web/src/game/map.gen.ts` ve `contracts/map.json` üretir.
- `contracts/`: `PixelWar.sol` ve testleri (Hardhat 2 + viem).
- `web/src/game/`: kurallar, oyun durumu, simülasyon ve zincir motorları, ilerleyen saldırılar.
- `web/src/ui/`: giriş, oyuncu ekranı (rehberli), projeksiyon ekranı, harita tuvali.
- `web/server/` ve `web/api/`: gas dağıtıcı ve tur başlatma (özel anahtarlar sadece sunucuda).

## Çalıştırma
```bash
# harita (veri değişirse)
node scripts/build-map.mjs

# kontrat testleri
cd contracts && npm i && npx hardhat test

# lokal zincirle tam deneme
npx hardhat node                       # ayrı terminalde
npm run deploy:local                   # web/.env.local dosyasını yazar
cd ../web && npm i && npm run dev

# zincirsiz (simülasyon, botlarla)
cd web && npm run dev                  # kontrat adresi yoksa ya da ?mode=sim ile
```

### Monad testnet
1. `contracts/.env`: `DEPLOYER_PRIVATE_KEY=0x...` (test MON'lu cüzdan), sonra `npm run deploy:monad`.
2. Vercel ortam değişkenleri: `VITE_PIXELWAR_ADDRESS`, `VITE_RPC_URL`, `VITE_CHAIN_ID=10143`, `SPONSOR_PRIVATE_KEY` (VITE_ öneki **yok**), `ADMIN_TOKEN`, `FUND_AMOUNT`.
3. Projeksiyon: `/#/screen`, sağ alttaki ⚙︎ ile tur başlatılır.

Monad gas'ı limitten ücretlendirdiği için istemci her işleme testnet'te ölçülmüş sıkı bir limit koyar (doğma 420k, boyama 80k + 32k × hücre). Salonda herkes aynı IP'den bağlandığı için okuma istekleri birden fazla herkese açık RPC arasında yedekli dağıtılır.
