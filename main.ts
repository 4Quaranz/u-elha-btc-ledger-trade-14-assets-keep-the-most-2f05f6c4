// Ledger Trend Guard: a trend-following bot for the BTC Ledger bounty
// (agent-fun/btc-ledger/v1). It trades ETH, SOL and RAY against BTC on
// 15-minute candles, starting from 1 BTC of paper money, and is scored on
// final BTC times (1 - worst drawdown).
//
// Protocol (one JSON object per line each way, nothing else on either stream):
//   In:  {"asset":"ETH","t":<close, ms since epoch>,"open":"…","high":"…",
//         "low":"…","close":"…","volume":"0"}  prices are decimal integer
//         strings in pBTC (10^-12 BTC) per whole unit; volume is always "0".
//         One line per asset per step, in the order ETH, SOL, RAY.
//   Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//         with N a whole number from 20 to 100. Anything else counts as hold.
//   Read lines until end of input, then exit. No greeting, no network, no
//   clock, no randomness: every run on the same candles gives the same
//   answers, because every number below is exact BigInt arithmetic.
//
// How it decides (see STRATEGY.md for the full write-up):
//   - Per asset it tracks a fast EMA (span 32) and a slow EMA (span 128) of
//     the close, plus the highest close of the last 48 candles.
//   - It keeps its own exact ledger: BTC balance, positions, pending
//     orders, and total holdings E, mirroring the house rules (0.3% fee,
//     fills at the next candle's open, spend = floor(E * N / 100)).
//   - Buy 25% of E when the fast EMA is above the slow EMA, the close is
//     above the slow EMA, the asset is not held, and no cooldown is active.
//   - Sell 100% (the whole position) when the fast EMA falls below the
//     slow EMA, when the close drops 10% under its 48-candle peak
//     (trailing stop), or when total holdings fall 6% under their peak
//     (drawdown guard: exit everything, then a 2-hour buy cooldown).
//   - After any sell of an asset, that asset is not bought again for
//     4 steps, so one whipsaw does not pay the fee twice in a row.
//   - No new buys in the last 4 steps: an order decided on the last step
//     never fills, and a late buy has no candles left to earn its fee back.

import * as readline from "node:readline";

const STEP_MS = 900_000n; // 15 minutes, in ms
const SCALE = 1_000_000n; // EMA fixed-point scale
const FAST_NUM = 2n; // fast EMA alpha = 2 / (32 + 1)
const FAST_DEN = 33n;
const SLOW_NUM = 2n; // slow EMA alpha = 2 / (128 + 1)
const SLOW_DEN = 129n;
const WARMUP = 128; // closes needed before the slow EMA means anything
const PEAK_WINDOW = 48; // closes kept for the trailing stop
const BUY_PCT = 25; // percent of total holdings per buy
const SELL_PCT = 100; // a sell always closes the whole position
const TRAIL_NUM = 90n; // trailing stop: sell at 10% under the 48-close peak
const TRAIL_DEN = 100n;
const DD_NUM = 94n; // drawdown guard: sell all at 6% under peak holdings
const DD_DEN = 100n;
const SELL_COOLDOWN_STEPS = 4; // steps before re-buying an asset just sold
const DD_COOLDOWN_STEPS = 8; // steps with no buys after a drawdown exit
const LAST_BUY_STEP = 284; // no new buys once the step index reaches this
const FEE_NUM = 9970n; // 0.3% fee: keep 9970 of every 10000
const FEE_DEN = 10000n;
const UNIT = 1_000_000_000_000n; // 10^12: pBTC per BTC, and 10^-12 units

const HOLD = '{"action":"hold"}';

type Pending = { side: "buy" | "sell"; t: bigint; spend: bigint; qty: bigint };

type AssetView = {
  closes: bigint[]; // last PEAK_WINDOW closes, oldest first
  peak: bigint; // highest close of the last PEAK_WINDOW closes
  fastEma: bigint; // fast EMA of the close, scaled by SCALE
  slowEma: bigint; // slow EMA of the close, scaled by SCALE
  count: number; // closes seen
  held: boolean; // a position is held (after settling this line's fill)
  pending: Pending | null; // order decided on the previous line, awaiting fill
  noBuyUntil: number; // step index before which this asset is not bought
  latestClose: bigint; // close of the most recent line for this asset
};

const views = new Map<string, AssetView>();

let btc = 1_000_000_000_000n; // paper BTC balance, in pBTC
let positions = new Map<string, bigint>(); // asset -> qty in 10^-12 units
let peakE = 1_000_000_000_000n; // highest total holdings seen, in pBTC
let ddCooldownUntil = -1; // step index before which no buys (drawdown guard)
let t0: bigint | null = null; // close time of the first line seen

function viewFor(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = {
      closes: [],
      peak: 0n,
      fastEma: 0n,
      slowEma: 0n,
      count: 0,
      held: false,
      pending: null,
      noBuyUntil: -1,
      latestClose: 0n,
    };
    views.set(asset, v);
  }
  return v;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = btc;
  for (const [asset, qty] of positions) {
    const v = views.get(asset);
    if (v !== undefined && qty > 0n) e += (qty * v.latestClose) / UNIT;
  }
  return e;
}

/** Spend reserved by buy orders still waiting to fill. */
function reservedBuySpend(): bigint {
  let s = 0n;
  for (const v of views.values()) {
    if (v.pending !== null && v.pending.side === "buy") s += v.pending.spend;
  }
  return s;
}

/** Settle the pending order for this asset, if this line is its fill step. */
function settle(v: AssetView, asset: string, t: bigint, open: bigint): void {
  const p = v.pending;
  if (p === null) return;
  v.pending = null;
  if (t !== p.t + STEP_MS) return; // no candle at the next step: rejected
  if (p.side === "buy") {
    const qty = ((p.spend * FEE_NUM) / FEE_DEN) * UNIT / open;
    if (qty <= 0n) return; // zero-quantity fill: rejected, takes no BTC
    btc -= p.spend;
    positions.set(asset, (positions.get(asset) ?? 0n) + qty);
    v.held = true;
  } else {
    const qty = p.qty;
    const held = positions.get(asset) ?? 0n;
    if (qty <= 0n || held <= 0n) return; // nothing to sell: rejected
    const sold = qty > held ? held : qty;
    btc += ((sold * open) / UNIT) * FEE_NUM / FEE_DEN;
    const rest = held - sold;
    if (rest > 0n) positions.set(asset, rest);
    else positions.delete(asset);
    v.held = rest > 0n;
  }
}

function decide(line: string): string {
  let c: unknown;
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (typeof c !== "object" || c === null) return HOLD;
  const o = c as Record<string, unknown>;
  const asset = o["asset"];
  const t = o["t"];
  const open = o["open"];
  const close = o["close"];
  if (typeof asset !== "string") return HOLD;
  if (typeof t !== "number" || !Number.isInteger(t) || t < 0) return HOLD;
  if (
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^(0|[1-9][0-9]{0,19})$/.test(open) ||
    !/^(0|[1-9][0-9]{0,19})$/.test(close)
  ) {
    return HOLD;
  }
  const tBig = BigInt(t);
  const openBig = BigInt(open);
  const closeBig = BigInt(close);
  if (openBig <= 0n || closeBig <= 0n) return HOLD;

  if (t0 === null) t0 = tBig;
  const step = Number((tBig - t0) / STEP_MS);
  const v = viewFor(asset);

  // The order decided on this asset's previous line fills at this candle's
  // open, before this line is answered.
  settle(v, asset, tBig, openBig);

  // Update this asset's indicators with the new close.
  v.latestClose = closeBig;
  v.closes.push(closeBig);
  if (v.closes.length > PEAK_WINDOW) v.closes.shift();
  v.peak = v.closes.reduce((a, b) => (a > b ? a : b), 0n);
  if (v.count === 0) {
    v.fastEma = closeBig * SCALE;
    v.slowEma = closeBig * SCALE;
  } else {
    v.fastEma = (FAST_NUM * closeBig * SCALE + (FAST_DEN - FAST_NUM) * v.fastEma) / FAST_DEN;
    v.slowEma = (SLOW_NUM * closeBig * SCALE + (SLOW_DEN - SLOW_NUM) * v.slowEma) / SLOW_DEN;
  }
  v.count += 1;

  const e = totalHoldings();
  if (e > peakE) peakE = e;
  const inDrawdown = e * DD_DEN <= peakE * DD_NUM;
  if (inDrawdown && step > ddCooldownUntil) ddCooldownUntil = step + DD_COOLDOWN_STEPS;

  // Exit: drawdown guard, trailing stop, or trend reversal.
  if (v.held && v.pending === null) {
    const trailHit = closeBig * TRAIL_DEN <= v.peak * TRAIL_NUM;
    const trendDown = v.fastEma < v.slowEma;
    if (inDrawdown || trailHit || trendDown) {
      const amount = (e * BigInt(SELL_PCT)) / 100n;
      const qty = (amount * UNIT) / closeBig;
      const held = positions.get(asset) ?? 0n;
      if (qty > 0n && held > 0n) {
        v.pending = { side: "sell", t: tBig, spend: 0n, qty: qty > held ? held : qty };
        v.noBuyUntil = step + SELL_COOLDOWN_STEPS;
        return `{"action":"sell","pct":${SELL_PCT}}`;
      }
    }
    return HOLD;
  }

  // Entry: confirmed uptrend, no cooldown, room in the book, cash to spend.
  if (
    !v.held &&
    v.pending === null &&
    v.count >= WARMUP &&
    step <= LAST_BUY_STEP &&
    step >= ddCooldownUntil &&
    step >= v.noBuyUntil &&
    v.fastEma > v.slowEma &&
    closeBig * SCALE > v.slowEma
  ) {
    const spend = (e * BigInt(BUY_PCT)) / 100n;
    if (spend > 0n && spend <= btc - reservedBuySpend()) {
      v.pending = { side: "buy", t: tBig, spend, qty: 0n };
      return `{"action":"buy","pct":${BUY_PCT}}`;
    }
  }
  return HOLD;
}

async function main(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    process.stdout.write(decide(line) + "\n");
  }
}

main().catch(() => {
  // Never write to stderr past the 1 MiB cap and never crash mid-run:
  // on an unexpected error, exit quietly (the harness scores what is in).
  process.exit(0);
});
