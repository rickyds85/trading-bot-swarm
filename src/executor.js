// Execution layer: reconcile the recommended style's live signal with the actual
// paper position, and place (or dry-run log) market orders to match. Positions
// are sized by notional with fractional shares so a $1,000 account fully deploys.
//
// The bot is long/flat-daily only — it never day-trades, which keeps it under
// the $25k Pattern Day Trader threshold.

import { getPosition, placeMarketOrder, closePosition } from "./broker.js";
import { backtestStyle } from "./simulator.js";
import { STYLE_BY_ID } from "./styles.js";
import { TEMPLATES } from "./templates.js";

// Pure decision rule: match the paper position to the style's desired exposure.
export function decideAction(wantLong, isLong) {
  if (wantLong && !isLong) return "buy";
  if (!wantLong && isLong) return "sell";
  return "hold";
}

// Replay the style on the symbol's latest bars and report whether it wants to be
// long right now (true = a trade was still open at the end of the backtest).
export function currentSignal(style, dataset, cache, config) {
  const res = backtestStyle(style, dataset, cache, config);
  return res.isLongAtEnd;
}

export async function reconcilePaperPosition({ recommendation, learned, datasets, cacheMap, config }) {
  const pt = config.paperTrading;
  const symbol = pt.symbol;

  const ds = datasets.find((d) => d.symbol === symbol);
  if (!ds) return { action: "none", reason: "missing data" };

  // Prefer the learned strategy (from walk-forward search); fall back to the
  // regime recommendation's fixed style.
  let style = null;
  let cache = null;
  let styleName = "none";
  const template = learned?.templateId ? TEMPLATES.find((t) => t.id === learned.templateId) : null;
  if (template) {
    style = template.factory(learned.params);
    cache = template.buildCache(ds, learned.params);
    styleName = learned.label || learned.templateId;
  } else if (recommendation && STYLE_BY_ID[recommendation.styleId]) {
    style = STYLE_BY_ID[recommendation.styleId];
    cache = cacheMap.get(symbol);
    styleName = recommendation.styleName;
  }
  if (!style || !cache) return { action: "none", reason: "no strategy" };

  const price = ds.closes[ds.closes.length - 1];
  const qty = Math.round((pt.notional / price) * 10000) / 10000; // fractional to 4 decimals
  const wantLong = currentSignal(style, ds, cache, config);

  const position = await getPosition(symbol);
  const isLong = Boolean(position && Number(position.qty) > 0);
  const action = decideAction(wantLong, isLong);

  let order = null;
  if (action === "buy") {
    order = pt.dryRun
      ? { dryRun: true, symbol, side: "buy", qty, price }
      : await placeMarketOrder(symbol, qty, "buy");
  } else if (action === "sell") {
    order = pt.dryRun
      ? { dryRun: true, symbol, side: "sell", qty, price }
      : await closePosition(symbol);
  }

  return {
    action,
    symbol,
    style: styleName,
    wantLong,
    isLong,
    qty,
    price,
    order,
  };
}
