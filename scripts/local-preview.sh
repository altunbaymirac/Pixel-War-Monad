#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
if [ -e web/.env.local ] && ! grep -qx 'VITE_CHAIN_ID=31337' web/.env.local; then
  echo 'Var olan web/.env.local korunuyor.' >&2; exit 1
fi
if (echo >/dev/tcp/127.0.0.1/8545) 2>/dev/null; then echo '8545 kullanımda'; exit 1; fi
(cd contracts && exec ./node_modules/.bin/hardhat node --hostname 127.0.0.1) > /tmp/pixelwar-hardhat.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..60}; do
  if curl -s http://127.0.0.1:8545/ >/dev/null; then break; fi
  sleep 0.5
done
kill -0 "$pid"
(cd contracts && npm run deploy:local && ./node_modules/.bin/hardhat run scripts/demo.ts --network localhost)
cd web
npm run dev -- --host 0.0.0.0 --port 3000 --strictPort
