// Market data: split-adjusted daily bars for backtesting. Preference order for
// the default loader is Alpaca (real historical bars) -> Yahoo Finance ->
// deterministic synthetic, so the tool runs fully offline when no keys/network
// are available. A separate Yahoo-first loader (`getYahooHistorical`) is used
// for long-horizon research (Alpaca's free feed caps ~1000 bars).

import { CONFIG } from "./config.js";
import { getAlpacaBars, alpacaConfigured } from "./alpaca.js";

let yf = null;
let yfLoadAttempted = false;

async function loadYF() {
  if (yfLoadAttempted) return yf;
  yfLoadAttempted = true;
  try {
    const { default: YahooFinance } = await import("yahoo-finance2");
    yf = new YahooFinance({ suppressNotices: ["yahooSurvey", "ripHistorical"] });
  } catch (e) {
    yf = null;
    console.warn("[data] yahoo-finance2 unavailable, using synthetic data:", e.message);
  }
  return yf;
}

// Deterministic PRNG so synthetic data is stable across runs.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function syntheticOHLC(symbol, bars, seed) {
  const rand = mulberry32(seed ?? hashString(symbol));
  const basePrice = 50 + rand() * 450;
  const mu = 0.0004;
  const sigma = 0.018;
  const dates = [];
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  const volumes = [];
  let price = basePrice;
  const start = new Date();
  start.setDate(start.getDate() - Math.round(bars * 1.4));
  for (let i = 0; i < bars; i++) {
    const z = (rand() + rand() + rand() - 1.5) * 1.15;
    const ret = mu + sigma * z;
    const open = price;
    const close = open * (1 + ret);
    opens.push(open);
    closes.push(close);
    highs.push(Math.max(open, close) * (1 + rand() * 0.012));
    lows.push(Math.min(open, close) * (1 - rand() * 0.012));
    volumes.push(Math.round(1e6 + rand() * 2e7));
    dates.push(new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10));
    price = close;
  }
  return { symbol, dates, opens, highs, lows, closes, volumes, synthetic: true };
}

// Pull `bars` daily bars from Yahoo Finance, oldest first, or null on failure.
async function fetchYahooDataset(symbol, bars) {
  const y = await loadYF();
  if (!y) return null;
  try {
    const period2 = new Date();
    const period1 = new Date();
    period1.setFullYear(period1.getFullYear() - Math.ceil((bars * 1.6) / 252));
    const res = await y.chart(symbol, { period1, period2, interval: "1d" });
    const rows = (res?.quotes ?? []).filter((r) => r.close != null);
    if (rows.length < Math.floor(bars * 0.5)) return null;
    rows.sort((a, b) => new Date(a.date) - new Date(b.date));
    return {
      symbol,
      dates: rows.map((r) => new Date(r.date).toISOString().slice(0, 10)),
      opens: rows.map((r) => r.open),
      highs: rows.map((r) => r.high),
      lows: rows.map((r) => r.low),
      closes: rows.map((r) => r.close),
      volumes: rows.map((r) => r.volume ?? 0),
      synthetic: false,
    };
  } catch (e) {
    console.warn(`[data] yahoo fetch failed for ${symbol}:`, e.message);
    return null;
  }
}

const cache = new Map();

export async function getHistorical(symbol, bars = CONFIG.backtestBars, forceRefresh = false) {
  if (!forceRefresh && cache.has(symbol)) return cache.get(symbol);
  let dataset = null;

  if (alpacaConfigured()) {
    const rows = await getAlpacaBars(symbol, bars);
    if (rows && rows.length >= Math.floor(bars * 0.5)) {
      dataset = {
        symbol,
        dates: rows.map((r) => r.date),
        opens: rows.map((r) => r.open),
        highs: rows.map((r) => r.high),
        lows: rows.map((r) => r.low),
        closes: rows.map((r) => r.close),
        volumes: rows.map((r) => r.volume),
        synthetic: false,
      };
    }
  }

  if (!dataset) dataset = await fetchYahooDataset(symbol, bars);

  if (!dataset) {
    console.warn(`[data] falling back to synthetic data for ${symbol}`);
    dataset = syntheticOHLC(symbol, bars, hashString(symbol));
  }

  cache.set(symbol, dataset);
  return dataset;
}

const yahooCache = new Map();

// Yahoo-first loader for long-horizon research. Falls back to the standard
// source (Alpaca -> Yahoo -> synthetic) when Yahoo returns nothing.
export async function getYahooHistorical(symbol, bars = 2000) {
  const key = `${symbol}:${bars}`;
  if (yahooCache.has(key)) return yahooCache.get(key);

  let dataset = await fetchYahooDataset(symbol, bars);
  if (!dataset) dataset = await getHistorical(symbol, bars);

  yahooCache.set(key, dataset);
  return dataset;
}
