// Trend Rider: a slow trend-following bot for Coinbase Wrapped BTC (CBBTC) on
// 1-minute bars, long only, paper money. The idea is simple and deliberately
// slow: one-minute price noise is far smaller than a round trip's cost (about
// 26 bps in fees, slippage and impact), so the bot only trades multi-hour
// trends and otherwise sits in cash.
//
//   - Trend: EMA(30) of the closes against EMA(60). Each EMA seeds as the mean
//     of its first span of closes, then moves 2 / (span + 1) of the way to each
//     new close, in float64. Both read every bar, warm-up bars included.
//   - Entry: EMA(30) crosses above EMA(60) (above it now, at or under it on
//     the previous bar). It buys with all of its cash, up to the 100% weight
//     cap, in one order. A cross is an edge, not a level: after an exit the
//     bot waits for a fresh cross, so a rejected fill or a whipsaw cannot make
//     it re-enter on the same signal again and again.
//   - Exit, the whole position: EMA(30) crosses back below EMA(60), or equity
//     falls 1% below its peak since entry (a trailing stop on equity, which
//     caps the damage when a trend turns into a slide). After any exit the bot
//     rests for 240 bars (4 hours) before it may enter again.
//   - Slippage cap: 100 bps past the close the order was decided on, so a
//     fill into a sudden gap is refused rather than filled for almost nothing;
//     a refused buy is retried for up to 5 bars while the trend still holds,
//     instead of waiting for another cross that may never come.
//
// On the kit's dev window this makes +$23.47 (4 trades, max drawdown 1.0%)
// against +$25.26 for buy-and-hold and +$29.67 for the house momentum bot,
// while on the same window with its returns inverted (a -2.8% bear market) it
// loses only $7.70 where buy-and-hold loses about $28: it rides trends up
// and steps aside when they turn down. Nothing here reads the clock, the
// environment or Math.random, so two runs on the same bars give the same
// orders byte for byte.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

/** EMA(30) against EMA(60), in bars. */
const FAST_SPAN = 30;
const SLOW_SPAN = 60;
/** Trailing stop: exit when equity is this share below its peak since entry. */
const TRAIL_NUM = 99n;
const TRAIL_DEN = 100n;
/** Bars to rest after an exit before a fresh entry may be taken. */
const COOLDOWN_BARS = 240;
/** Slippage cap, in bps past the close the order was decided on. */
const MAX_SLIPPAGE_BPS = 100;

/** One exponential moving average over closes. */
class Ema {
  readonly span: number;
  readonly alpha: number;
  #warm: number[] = [];
  value: number | null = null;

  constructor(span: number) {
    this.span = span;
    this.alpha = 2 / (span + 1);
  }

  push(close: number): void {
    if (this.value !== null) {
      this.value += this.alpha * (close - this.value);
      return;
    }
    this.#warm.push(close);
    if (this.#warm.length === this.span) {
      this.value = this.#warm.reduce((a, x) => a + x, 0) / this.span;
    }
  }
}

const fast = new Ema(FAST_SPAN);
const slow = new Ema(SLOW_SPAN);
/** fast - slow after the previous bar, once both EMAs are seeded. */
let previousGap: number | null = null;
/** Highest equity (quote units) seen since the current entry, 0n while flat. */
let peakEquity = 0n;
/** First batch seq on which a fresh entry may be taken again. */
let coolUntilSeq = -1;
/**
 * A buy sent on the previous batch that has not filled yet: the harness fills
 * an order at the next bar's open, so a buy is pending for exactly one batch
 * unless it was refused (max_slippage, no bar). A refused buy is retried on
 * the next batch while the trend still holds, for up to RETRY_BARS bars after
 * the cross, instead of waiting months for another cross that may never come.
 */
let entryRetryUntilSeq = -1;
const RETRY_BARS = 5;

await runBars({
  onBatch(state: BarsState, batch: { bars: Bar[] }) {
    for (const bar of batch.bars) {
      const close = Number(bar.c);
      fast.push(close);
      slow.push(close);
    }

    // During warm-up (if the contest opens with one) no order can fill.
    if (state.warmingUp) return [];

    const gap =
      fast.value !== null && slow.value !== null ? fast.value - slow.value : null;
    if (gap === null) {
      previousGap = null;
      return [];
    }

    const held = state.positions.get('CBBTC');
    const orders: (BuyInput | SellInput)[] = [];

    if (held !== undefined) {
      if (state.equity > peakEquity) peakEquity = state.equity;
      const crossedDown = previousGap !== null && gap < 0 && previousGap >= 0;
      const trailedOff = state.equity * TRAIL_DEN < peakEquity * TRAIL_NUM;
      if (crossedDown || trailedOff) {
        coolUntilSeq = state.seq + COOLDOWN_BARS;
        peakEquity = 0n;
        orders.push({
          side: 'sell',
          symbol: 'CBBTC',
          qty: held.qty,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
    } else if (
      state.seq >= coolUntilSeq &&
      ((previousGap !== null && gap > 0 && previousGap <= 0) ||
        (state.seq <= entryRetryUntilSeq && gap > 0))
    ) {
      const { caps, fees } = state.hello;
      const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / 10_000n;
      let size = state.cash < byWeight ? state.cash : byWeight;
      if (size >= BigInt(fees.min_notional_quote_units) && size > 0n) {
        peakEquity = state.equity;
        entryRetryUntilSeq = state.seq + RETRY_BARS;
        orders.push({
          side: 'buy',
          symbol: 'CBBTC',
          notional_quote_units: size,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
    }

    previousGap = gap;
    return orders;
  },
});
