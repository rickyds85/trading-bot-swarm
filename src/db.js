// Persistent backtest-trade database (SQLite via node:sqlite). Every simulated
// stock trade is logged so it accumulates into a research dataset.

import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.resolve(__dirname, "..", "trades.db");

let db = null;

function getDb() {
  if (db) return db;
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS trades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      style_id TEXT,
      style_name TEXT,
      entry_date TEXT,
      exit_date TEXT,
      entry_price REAL,
      exit_price REAL,
      shares INTEGER,
      pnl REAL,
      return_pct REAL,
      win INTEGER,
      bars_held INTEGER,
      reason TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_trades_style ON trades(style_id);
    CREATE INDEX IF NOT EXISTS idx_trades_symbol ON trades(symbol);
  `);
  return db;
}

export function insertTrade(t) {
  try {
    const d = getDb();
    const stmt = d.prepare(`
      INSERT INTO trades (
        symbol, style_id, style_name, entry_date, exit_date, entry_price,
        exit_price, shares, pnl, return_pct, win, bars_held, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      t.symbol,
      t.styleId ?? null,
      t.styleName ?? null,
      t.entryDate ?? null,
      t.exitDate ?? null,
      t.entryPrice ?? null,
      t.exitPrice ?? null,
      t.shares ?? null,
      t.pnl ?? null,
      t.returnPct ?? null,
      t.win ? 1 : 0,
      t.barsHeld ?? null,
      t.reason ?? null
    );
  } catch (e) {
    console.warn("[db] insert failed:", e.message);
  }
}

export function clearTrades() {
  try {
    getDb().exec("DELETE FROM trades");
  } catch (e) {
    console.warn("[db] clear failed:", e.message);
  }
}

export function queryTrades({ limit = 50, styleId = null, symbol = null } = {}) {
  try {
    const d = getDb();
    let sql = "SELECT * FROM trades";
    const conds = [];
    const args = [];
    if (styleId) {
      conds.push("style_id = ?");
      args.push(styleId);
    }
    if (symbol) {
      conds.push("symbol = ?");
      args.push(symbol);
    }
    if (conds.length) sql += " WHERE " + conds.join(" AND ");
    sql += " ORDER BY id DESC LIMIT ?";
    args.push(limit);
    return d.prepare(sql).all(...args);
  } catch (e) {
    console.warn("[db] query failed:", e.message);
    return [];
  }
}

export function dbStats() {
  try {
    const d = getDb();
    const total = d.prepare("SELECT COUNT(*) AS c FROM trades").get().c;
    const wins = d.prepare("SELECT COUNT(*) AS c FROM trades WHERE win = 1").get().c;
    const styles = d.prepare("SELECT COUNT(DISTINCT style_id) AS c FROM trades").get().c;
    return { total, wins, styles, winRate: total ? wins / total : 0 };
  } catch {
    return { total: 0, wins: 0, styles: 0, winRate: 0 };
  }
}
