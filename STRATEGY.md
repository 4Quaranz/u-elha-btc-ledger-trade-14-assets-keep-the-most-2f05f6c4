# Strategy: Ledger Trend Guard

## The game

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles (288 steps, 72 hours). Each candle line
is answered with one decision — buy, sell or hold — with a size of 20%
to 100% of total holdings. Every trade fills at the next candle's open
and pays a 0.3% fee. The score is the final BTC times one minus the
worst drawdown, so a bot that keeps its BTC while giving back the least
wins. An entry with no filled trade ranks below every entry that traded.

## Signals

Per asset the bot tracks, from the close price only (open and close are
the only prices anything fills or marks at; high and low are information
only, volume is always 0):

- **Fast EMA, span 32**, and **slow EMA, span 128**, of the close, in
  exact fixed-point integer arithmetic (scaled by 1,000,000). No floats
  anywhere, so the two grading runs agree bit for bit. The spans are
  deliberately slow: on 15-minute candles the house momentum baseline
  (440 trades, 0.23 BTC of fees) shows that fast signals drown in the
  0.3% fee, while a 32/128 pair only trades confirmed multi-hour trends.
- **48-candle peak close**: the highest close of the last 48 candles
  (12 hours), for the trailing stop.

## Entries

Buy **25% of total holdings** when all of these hold:

1. At least 128 closes have been seen (the slow EMA is meaningful).
2. The fast EMA is above the slow EMA **and** the close is above the
   slow EMA — the uptrend is confirmed, not just a one-candle bounce.
3. The asset is not already held and has no order waiting to fill.
4. No cooldown is active: 4 steps after selling that asset, 8 steps
   after a drawdown exit.
5. The step index is at most 284, so a new position still has candles
   left to earn back its 0.3% fee (an order on the last step never fills).
6. At most three positions at once, and the BTC balance covers the
   spend after reserving the spends of buy orders still waiting to fill.

25% is above the 20% minimum trade size and small enough that three
assets together deploy at most 75% of holdings, leaving cash to catch
the next trend without a rejected order.

## Exits

Sell **100%** — the whole position — when any of these fires:

1. **Trend reversal**: the fast EMA falls below the slow EMA.
2. **Trailing stop**: the close falls 10% under the asset's 48-candle
   peak close.
3. **Drawdown guard**: total holdings fall 6% under their peak. The
   bot then exits every position it holds and takes an 8-step buy
   cooldown, so a falling market cannot drag the equity curve down
   candle after candle.

A sell decided on a line is sized from total holdings at that moment,
capped at the position held, so it always closes the position in full.

## Why this shape

The fee makes overtrading expensive: a round trip costs 0.6%, so the
bot only trades on a confirmed EMA cross or a stop, never on a single
candle's direction, and a 4-step cooldown after each sell stops one
whipsaw from paying the fee twice. The drawdown guard matters because
the score multiplies the final BTC by (1 − worst drawdown): giving back
6% of equity costs 6% of score even if the BTC is later recovered, so
exiting early into cash protects the score directly. Sizing at 25% per
asset keeps any single bad trade small while still putting most of the
book to work when all three assets trend together.

## The bot's own ledger

The harness sends no balance, so the bot keeps its own exact ledger,
mirroring the house rules in integers (pBTC for BTC, 10^-12 units for
quantities):

- A buy's spend is `floor(E * 25 / 100)`; it fills at the next candle's
  open as `floor(floor(spend * 9970 / 10000) * 10^12 / open)`.
- A sell's quantity is computed at decision time from total holdings
  and the latest close, and fills at the next open for
  `floor(value(qty, open) * 9970 / 10000)` pBTC.
- An order fills only when the asset's next line closes exactly 15
  minutes later; otherwise it was rejected (no candle) and nothing
  changed. Total holdings E are the BTC balance plus every position at
  its latest close, with pending buys still counted as BTC until they
  fill.
