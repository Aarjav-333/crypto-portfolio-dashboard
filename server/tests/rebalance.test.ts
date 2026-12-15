import { describe, expect, it } from 'vitest';
import { computeRebalance } from '../src/services/rebalance.service.js';

const positions = [
  { assetId: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', priceUsd: 50_000, quantity: 1.2, valueUsd: 60_000 }, // 60%
  { assetId: 'ethereum', symbol: 'ETH', name: 'Ethereum', priceUsd: 2_000, quantity: 15, valueUsd: 30_000 }, // 30%
  { assetId: 'solana', symbol: 'SOL', name: 'Solana', priceUsd: 100, quantity: 100, valueUsd: 10_000 }, // 10%
];

describe('computeRebalance', () => {
  it('flags overweight assets as SELL and underweight as BUY with exact trade sizes', () => {
    const targets = new Map([['bitcoin', 40], ['ethereum', 30], ['solana', 30]]);
    const { rows, summary } = computeRebalance(positions, targets, 1, 0.1);
    const btc = rows.find((r) => r.assetId === 'bitcoin')!;
    const eth = rows.find((r) => r.assetId === 'ethereum')!;
    const sol = rows.find((r) => r.assetId === 'solana')!;

    expect(btc).toMatchObject({ action: 'SELL', needsAction: true, driftPct: 20, tradeValueUsd: 20_000, tradeQty: 0.4, postTradePct: 40 });
    expect(eth).toMatchObject({ action: 'HOLD', needsAction: false, tradeValueUsd: 0 });
    expect(sol).toMatchObject({ action: 'BUY', needsAction: true, driftPct: -20, tradeValueUsd: 20_000, tradeQty: 200, postTradePct: 30 });

    expect(summary.totalFeesUsd).toBe(40); // 0.1% of 40,000 traded
    expect(summary.netCashFlowUsd).toBe(-40);
    expect(summary.netWorthAfterUsd).toBe(99_960);
    expect(summary.tradesRequired).toBe(2);
    expect(summary.maxDriftAfterPct).toBe(0);
  });

  it('keeps assets inside the tolerance band on HOLD', () => {
    const targets = new Map([['bitcoin', 59.5], ['ethereum', 30.5], ['solana', 10]]);
    const { rows, summary } = computeRebalance(positions, targets, 1, 0.1);
    expect(rows.every((r) => r.action === 'HOLD')).toBe(true);
    expect(summary.tradesRequired).toBe(0);
    expect(summary.totalFeesUsd).toBe(0);
  });

  it('rejects an empty portfolio', () => {
    expect(() => computeRebalance([], new Map(), 1, 0.1)).toThrow(/no value/);
  });
});
