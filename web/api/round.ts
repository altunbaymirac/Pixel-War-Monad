import type { VercelRequest, VercelResponse } from "@vercel/node";
import { startRound } from "../server/handlers.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST" });
  try {
    const r = await startRound(req.body, process.env);
    res.status(r.status).json(r.body);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message.slice(0, 120) });
  }
}
