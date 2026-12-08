import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL, SESSION_CONFIG } from "./config.js";

const app = express();
const port = Number(process.env.PORT || 3001);
const origin = process.env.CLIENT_ORIGIN || process.env.RENDER_EXTERNAL_URL || "http://localhost:5173";
const clientBuildPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../client/dist");
if (process.env.TRUST_PROXY === "true") app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: { directives: { "connect-src": ["'self'", "https://api.openai.com"] } }
}));
app.use(cors({ origin, methods: ["GET", "POST"], allowedHeaders: ["Content-Type"] }));
app.use(express.json({ limit: "16kb" }));

const tokenLimiter = rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many session requests. Please wait a moment." } });

app.get("/api/health", (_req, res) => res.json({ ok: true, model: MODEL, timestamp: new Date().toISOString() }));

// In production, put application authentication in front of this endpoint.
// It returns only a short-lived Realtime client secret, never the permanent API key.
app.post("/api/realtime/token", tokenLimiter, async (req, res) => {
  // Browser-only session bootstrap: reject missing or foreign Origins. This is defense-in-depth, not a substitute for app-user authentication.
  if (req.get("origin") !== origin) return res.status(403).json({ error: "Origin not allowed." });
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: "Server is missing OPENAI_API_KEY. Configure server/.env." });

  try {
    const upstream = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expires_after: { anchor: "created_at", seconds: 600 }, session: SESSION_CONFIG }),
      signal: AbortSignal.timeout(15_000)
    });
    const payload: any = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      console.error("Realtime credential request failed", upstream.status, payload?.error?.type || "upstream_error");
      return res.status(502).json({ error: payload?.error?.message || "Could not create a Realtime credential." });
    }
    const value = payload?.value || payload?.client_secret?.value;
    const expiresAt = payload?.expires_at || payload?.client_secret?.expires_at;
    if (typeof value !== "string" || !value || typeof expiresAt !== "number") {
      console.error("Realtime credential response did not match the expected schema");
      return res.status(502).json({ error: "Realtime returned an unexpected credential response." });
    }
    return res.json({ value, expires_at: expiresAt, model: MODEL });
  } catch (error) {
    console.error("Realtime credential service unavailable", error instanceof Error ? error.name : "unknown");
    return res.status(502).json({ error: "Realtime credential service is unavailable. Try again." });
  }
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
app.use(express.static(clientBuildPath));
app.get("*", (_req, res) => res.sendFile(resolve(clientBuildPath, "index.html")));
app.listen(port, () => console.log(`Voice agent API listening on http://localhost:${port}`));
