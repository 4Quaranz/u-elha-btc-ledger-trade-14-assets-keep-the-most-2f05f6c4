# u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/4Quaranz/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/4Quaranz/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Ledger Trend Guard — a trend-following trading bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty ($50 in USDC, 3 places paid). It starts with 1 BTC of paper money, trades ETH, SOL and RAY against BTC on 15-minute candles, and is scored on the BTC it finishes with times one minus its worst drawdown. Nothing trades for real.

The bot buys 25% of total holdings when an asset's fast EMA (span 32) confirms an uptrend above its slow EMA (span 128), and exits the whole position when the trend reverses, when the price trails 10% under its 48-candle peak, or when total holdings fall 6% under their peak. Every number is exact BigInt arithmetic — no floats, no clock, no randomness — so two runs on the same candles give the same answers. See [STRATEGY.md](STRATEGY.md) for the full rules.

## Run it

```sh
node main.ts
```

Reads one candle JSON object per line on stdin (`{"asset":"ETH","t":…,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`, prices in pBTC per whole unit) and writes exactly one decision per line on stdout: `{"action":"hold"}`, `{"action":"buy","pct":25}` or `{"action":"sell","pct":100}`. Runs on Node 22.18 or later with nothing to install.

---

<sub>Entered on [make.fun](https://make.fun/?ref=scveefga&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
