// Technical indicators. All functions return arrays aligned with the input,
// with `null` in warmup positions where insufficient data exists.

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) continue;
    if (i === period - 1) {
      let s = 0;
      for (let j = 0; j < period; j++) s += values[j];
      prev = s / period;
    } else {
      prev = values[i] * k + prev * (1 - k);
    }
    out[i] = prev;
  }
  return out;
}

export function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    const gain = Math.max(change, 0);
    const loss = Math.max(-change, 0);
    if (i <= period) {
      avgGain += gain / period;
      avgLoss += loss / period;
      if (i === period) out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
  }
  return out;
}

export function bollinger(values, period = 20, k = 2) {
  const middle = sma(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  const percentB = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) variance += (values[j] - middle[i]) ** 2;
    const sd = Math.sqrt(variance / period);
    upper[i] = middle[i] + k * sd;
    lower[i] = middle[i] - k * sd;
    const width = upper[i] - lower[i];
    percentB[i] = width === 0 ? 0.5 : (values[i] - lower[i]) / width;
  }
  return { middle, upper, lower, percentB };
}

export function macd(values, fast = 12, slow = 26, signal = 9) {
  const fastE = ema(values, fast);
  const slowE = ema(values, slow);
  const macdLine = values.map((_, i) =>
    fastE[i] != null && slowE[i] != null ? fastE[i] - slowE[i] : null
  );
  const signalLine = new Array(values.length).fill(null);
  const hist = new Array(values.length).fill(null);
  const k = 2 / (signal + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    if (macdLine[i] == null) continue;
    prev = prev == null ? macdLine[i] : macdLine[i] * k + prev * (1 - k);
    signalLine[i] = prev;
    hist[i] = macdLine[i] - prev;
  }
  return { macd: macdLine, signal: signalLine, hist };
}

export function atr(highs, lows, closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  let prev = null;
  for (let i = 0; i < closes.length; i++) {
    const tr =
      i === 0
        ? highs[0] - lows[0]
        : Math.max(
            highs[i] - lows[i],
            Math.abs(highs[i] - closes[i - 1]),
            Math.abs(lows[i] - closes[i - 1])
          );
    prev = i === 0 ? tr : (prev * (period - 1) + tr) / period;
    if (i >= period - 1) out[i] = prev;
  }
  return out;
}

export function momentum(values, period = 10) {
  const out = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i++) out[i] = values[i] - values[i - period];
  return out;
}

export function rateOfChange(values, period = 10) {
  const out = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i++) {
    const prev = values[i - period];
    if (prev !== 0) out[i] = (values[i] - prev) / prev;
  }
  return out;
}

// Rolling max/min over the `period` bars *before* index i (excludes the current
// bar so a breakout entry never sees its own bar).
export function donchian(values, period = 20) {
  const high = new Array(values.length).fill(null);
  const low = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period; j < i; j++) {
      if (values[j] > hi) hi = values[j];
      if (values[j] < lo) lo = values[j];
    }
    high[i] = hi;
    low[i] = lo;
  }
  return { high, low };
}

export function realizedVolatility(closes, period = 20) {
  const out = new Array(closes.length).fill(null);
  for (let i = period; i < closes.length; i++) {
    const rets = [];
    for (let j = i - period + 1; j <= i; j++) rets.push(Math.log(closes[j] / closes[j - 1]));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance =
      rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1);
    out[i] = Math.sqrt(variance) * Math.sqrt(252);
  }
  return out;
}
