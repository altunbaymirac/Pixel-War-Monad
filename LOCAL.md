# Yerel Pixel War

Node 24 ile proje kökünden çalıştırın. 3000 ve 8545 portları boş olmalı.
Bu sürüm yeni kontrat gerektirir. Mevcut testnet adresine bağlamayın.

```sh
(cd contracts && npm ci && npm test)
(cd web && npm ci --legacy-peer-deps && npm run build)
bash scripts/local-preview.sh
```

Betik Hardhat ağını başlatır ve yerel kontratı kurar. web/.env.local için temiz bir çalışma kopyası kullanın.
Başlangıç haritasındaki sekiz Bot hesabı örnek hamleler yapar. Yeni turlarda otomatik oynamazlar.
Yerel ağdaki örnek veriler sunucu kapanınca kaybolur.
Oyun için /, projeksiyon için /#/screen, bağımsız hareketli bot simülasyonu için /?mode=sim kullanın.
Projeksiyondaki dişli ile yeni tur başlatabilirsiniz. Yerel yönetim parolasızdır. Sunucuyu özel ağda kullanın.

Asker birimi kontratta 1/100 askerdir. Pastırma üretimi %20, Mantı kapasitesi %35 artar.
Erciyes hücresi 2,54 asker tutar. Yağlama her 7 boş hücrede 1 asker kazanır.
Başlangıçtaki ücretsiz doğma hücreleri kişisel puan veya iade kazandırmaz.
Kişisel sıralama sıralı Painted olaylarından üretilir. Boş piksel 1, rakip 2 ve ilçe hakimiyetini kazandıran hamle ilçe başına 10 puan verir.
Takım skorları ve tur sonu kazanan ilanı mevcut host mekanizmasını kullanır.

Sıralama testi için web dizininde çalıştırın.
```sh
node_modules/.bin/esbuild test/ranking.test.ts --bundle --platform=node --outfile=/tmp/pw-ranking.cjs && node /tmp/pw-ranking.cjs
```
