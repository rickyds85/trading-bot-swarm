// Market data from Alpaca. Uses the Alpaca Data API v2 (IEX feed for paper
// accounts, SIP for live accounts) to pull split-adjusted daily bars for
// backtesting.

import { loadEnv } from "../env.js";

const BASE = "https://data.alpaca.markets/v2";

let cached = null;
function cfg() {
  if (cached) return cached;
  const env = loadEnv();
  const paper = (env.ALPACA_PAPER ?? "true") !== "false";
  cached = {
    key: env.ALPACA_API_KEY,
    secret: env.ALPACA_SECRET_KEY,
    feed: env.ALPACA_FEED || (paper ? "iex" : "sip"),
  };
  return cached;
}

export function alpacaConfigured() {
  const c = cfg();
  return Boolean(c.key && c.secret);
}

let announced = false;

/**
 * Fetch split-adjusted daily bars for a symbol, oldest first.
 * @returns {Array<{date:string,open:number,high:number,low:number,close:number,volume:number}> | null}
 */
export async function getAlpacaBars(symbol, bars = 750) {
  const c = cfg();
  if (!c.key || !c.secret) return null;
  // The free (IEX) feed is 15-minute delayed and returns `bars:null` when asked
  // with `limit` (which reads up to "now"). Use explicit start/end dates instead,
  // spanning ~`bars` trading days (~252/year) so the range stays under Alpaca's
  // 1000-bar single-page cap and returns the *most recent* bars.
  const end = new Date();
  const start = new Date();
  start.setFullYear(start.getFullYear() - Math.ceil(bars / 252));
  const url =
    `${BASE}/stocks/${encodeURIComponent(symbol)}/bars` +
    `?timeframe=1Day&start=${start.toISOString().slice(0, 10)}&end=${end.toISOString().slice(0, 10)}` +
    `&adjustment=split&feed=${c.feed}`;
  try {
    const res = await fetch(url, {
      headers: {
        "APCA-API-KEY-ID": c.key,
        "APCA-API-SECRET-KEY": c.secret,
      },
    });
    if (!res.ok) {
      if (!announced) {
        announced = true;
        console.warn(
          `[data] Alpaca bars failed (HTTP ${res.status}, feed=${c.feed}) — ` +
            "401 = wrong keys, 403 = no data subscription, 422 = invalid feed."
        );
      }
      return null;
    }
    const data = await res.json();
    const rows = data.bars ?? [];
    if (!rows.length) {
      if (!announced) {
        announced = true;
        console.warn(
          `[data] Alpaca returned empty bars (feed=${c.feed}) — ` +
            "a live account must be funded (or use paper-trading keys) to unlock market data."
        );
      }
      return null;
    }
    rows.sort((a, b) => new Date(a.t) - new Date(b.t));
    if (!announced) {
      announced = true;
      console.log(`[data] using Alpaca historical bars (feed=${c.feed})`);
    }
    return rows.map((b) => ({
      date: new Date(b.t).toISOString().slice(0, 10),
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v ?? 0,
    }));
  } catch (e) {
    console.warn("[data] alpaca bars failed:", e.message);
    return null;
  }
}
