// HTTP server: serves the dashboard and exposes the REST API.

import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Manager } from "./src/manager.js";
import { CONFIG } from "./src/config.js";
import { queryTrades, dbStats } from "./src/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const manager = new Manager(CONFIG);
await manager.init();
console.log(
  `[server] backtested ${manager.results.length} styles over ${manager.datasets.length} symbols`
);
console.log(
  `[server] regime=${manager.regime?.label} (confidence ${manager.regime?.confidence}, breadth ${manager.regime?.breadth}) -> recommend ${manager.recommendation?.styleName ?? "none"}`
);

app.get("/api/state", (req, res) => res.json(manager.getState()));

app.get("/api/trades", (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 500);
  const styleId = req.query.style || null;
  const symbol = req.query.symbol || null;
  res.json({ trades: queryTrades({ limit, styleId, symbol }), stats: dbStats() });
});

app.post("/api/run", async (req, res) => {
  if (manager.status === "backtesting") {
    return res.status(409).json({ error: "backtest in progress" });
  }
  res.json({ started: true });
  manager.runBacktests().catch((e) => console.error("[run] error:", e));
});

const PORT = Number(process.env.PORT) || 8787;
const server = app.listen(PORT, () => {
  console.log(`[server] Trading Style Backtester -> http://localhost:${PORT}`);
});
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`[server] port ${PORT} is already in use — another instance is likely running.`);
    console.error("[server] Stop it (or change PORT in .env) and try again.");
    process.exit(1);
  }
  throw err;
});

// Continuous re-evaluation loop: re-pull latest bars, recompute regime + ranking.
const intervalMs = CONFIG.refreshIntervalMs || 60 * 60 * 1000;
setInterval(() => {
  manager
    .refresh()
    .then(() => console.log(`[daemon] refreshed (regime=${manager.regime?.label})`))
    .catch((e) => console.error("[daemon] refresh error:", e.message));
}, intervalMs);
console.log(`[server] daemon loop: refresh every ${Math.round(intervalMs / 60000)} min`);
