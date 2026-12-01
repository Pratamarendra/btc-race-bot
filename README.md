# Trend Rider — BTC trading bot

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Pratamarendra/btc-race-bot/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Pratamarendra/btc-race-bot/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A slow trend-following bot for [make.fun](https://make.fun/bounty/btc-race-24h-20261201-1800)'s "Race a BTC trading bot live for 24 hours" bounty. It trades Coinbase Wrapped BTC (CBBTC) against USDC, minute by minute, with $1,000 of paper money — nothing is traded for real.

## Strategy

One-minute price noise is far smaller than a round trip's cost (about 26 bps in fees, slippage and impact), so the bot only trades multi-hour trends and otherwise sits in cash:

- **Trend:** EMA(30) of the closes against EMA(60).
- **Entry:** EMA(30) crosses above EMA(60). Buys with all of its cash, up to the 100% weight cap, in one order. A refused buy is retried for up to 5 bars while the trend still holds.
- **Exit:** the whole position when EMA(30) crosses back below EMA(60), or when equity falls 1% below its peak since entry (trailing stop). After any exit the bot rests for 240 bars (4 hours) before it may enter again.
- **Slippage cap:** 100 bps past the close the order was decided on.

## Dev result

Graded locally with the kit's own harness (`grade-local --driver process`):

| Metric | Value |
|---|---|
| Net PnL (dev window) | **+$23.47** |
| Trades | 4 |
| Max drawdown | 1.01% |
| Fees paid | $1.62 |
| Deterministic | yes — two runs reproduce byte for byte |

For comparison on the same dev window: buy-and-hold +$25.26, house momentum bot +$29.67, EMA-cross baseline −$107.37, ADX-momentum −$40.00. On the dev window with its returns inverted (a −2.8% bear market) this bot loses only $7.70, where buy-and-hold loses about $28.

## Run

The entrypoint is `main.ts` (Node 22, standard library only; `vendor/makefun-bars.ts` is the kit's SDK shim, copied byte for byte):

```sh
node main.ts
```

It speaks `agent-fun/bars-replay/v1` on stdin/stdout: one JSON line per minute, one reply per batch.
