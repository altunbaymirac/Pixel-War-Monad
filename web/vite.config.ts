import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { finalizeRound, fund, startRound, tickAgents, type ServerEnv } from "./server/handlers";

/** Geliştirmede /api uçlarını Vite içinde çalıştırır (Vercel'de api/*.ts aynı işi görür) */
function api(env: ServerEnv): Plugin {
  const routes = { "/api/fund": fund, "/api/round": startRound, "/api/finalize": finalizeRound, "/api/tick": tickAgents };
  return {
    name: "pixelwar-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const fn = routes[req.url as keyof typeof routes];
        if (!fn || req.method !== "POST") return next();
        let raw = "";
        for await (const chunk of req) raw += chunk;
        try {
          const r = await fn(JSON.parse(raw || "{}"), env);
          res.statusCode = r.status;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(r.body));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: (e as Error).message.slice(0, 120) }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "") as ServerEnv;
  return { plugins: [react(), api(env)], server: { host: true } };
});
