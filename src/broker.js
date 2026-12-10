// Alpaca PAPER trading API client. Paper-only — this module must never hit the
// live trading API (`api.alpaca.markets`). Market orders use fractional-share
// quantities (qty to 4 decimals) so a small ($1,000) account can fully deploy.
//
// Every request retries transient network failures and 429/5xx responses with
// exponential backoff (3 attempts). Orders carry a `client_order_id` so a retry
// after a dropped response cannot double-fill. Network errors surface the
// underlying cause (e.g. ENOTFOUND, ECONNRESET, TimeoutError) for diagnosability.

import { loadEnv } from "../env.js";

const PAPER_BASE = "https://paper-api.alpaca.markets/v2";
const MAX_ATTEMPTS = 3;

function auth() {
  const env = loadEnv();
  return { key: env.ALPACA_API_KEY, secret: env.ALPACA_SECRET_KEY };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function clientOrderId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// HTTP statuses worth retrying (rate limit / transient server errors).
export function retryableStatus(status) {
  return status === 429 || status >= 500;
}

async function request(method, path, body) {
  const { key, secret } = auth();
  const url = `${PAPER_BASE}${path}`;
  const options = {
    method,
    headers: {
      "APCA-API-KEY-ID": key,
      "APCA-API-SECRET-KEY": secret,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  };

  let lastErr = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let res;
    try {
      res = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
    } catch (e) {
      lastErr = e;
      if (attempt < MAX_ATTEMPTS) {
        await sleep(250 * 2 ** (attempt - 1));
        continue;
      }
      const code = e?.cause?.code || e?.code || e?.name || "network";
      throw new Error(
        `Alpaca paper API ${method} ${path} unreachable (${code}): ${e?.message ?? "fetch failed"}`
      );
    }

    if (retryableStatus(res.status) && attempt < MAX_ATTEMPTS) {
      lastErr = new Error(`HTTP ${res.status}`);
      await sleep(250 * 2 ** (attempt - 1));
      continue;
    }

    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (!res.ok) {
      const err = new Error(`Alpaca paper API ${res.status}: ${text.slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  throw new Error(
    `Alpaca paper API ${method} ${path} failed after ${MAX_ATTEMPTS} attempts: ${lastErr?.message ?? "unknown"}`
  );
}

export function getAccount() {
  return request("GET", "/account");
}

// Returns the open position for `symbol`, or null when flat.
export async function getPosition(symbol) {
  try {
    return await request("GET", `/positions/${encodeURIComponent(symbol)}`);
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

export function listPositions() {
  return request("GET", "/positions");
}

// Market order with fractional-share quantity (notional-based sizing).
export function placeMarketOrder(symbol, qty, side) {
  return request("POST", "/orders", {
    symbol,
    qty: String(qty),
    side, // "buy" | "sell"
    type: "market",
    time_in_force: "day",
    client_order_id: clientOrderId(),
  });
}

export function closePosition(symbol) {
  return request("DELETE", `/positions/${encodeURIComponent(symbol)}`);
}
