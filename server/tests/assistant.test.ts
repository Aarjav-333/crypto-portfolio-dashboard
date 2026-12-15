import { describe, expect, it } from 'vitest';
import { classify, parseAlert, parseAmount, parseTrade } from '../src/services/assistant.service.js';
import { maxDrawdownPct } from '../src/services/benchmark.service.js';

describe('natural-language parsing', () => {
  it('parses amounts with k/m suffixes and separators', () => {
    expect(parseAmount('90', 'k')).toBe(90_000);
    expect(parseAmount('1.5', 'm')).toBe(1_500_000);
    expect(parseAmount('45,000')).toBe(45_000);
  });

  it('extracts price alerts', () => {
    expect(parseAlert('Alert me if BTC drops below 40k')).toMatchObject({ coin: { id: 'bitcoin' }, direction: 'below', targetPrice: 40_000 });
    expect(parseAlert('notify me when ethereum goes above $2,500')).toMatchObject({ coin: { id: 'ethereum' }, direction: 'above', targetPrice: 2_500 });
    expect(parseAlert('what is the price of BTC')).toBeNull();
  });

  it('extracts trades', () => {
    expect(parseTrade('Buy 0.5 SOL')).toMatchObject({ side: 'buy', quantity: 0.5, coin: { id: 'solana' } });
    expect(parseTrade('sold 2 eth at 1500')).toMatchObject({ side: 'sell', quantity: 2, coin: { id: 'ethereum' }, priceUsd: 1500 });
    expect(parseTrade('should I buy?')).toBeNull();
  });

  it('classifies intents', () => {
    expect(classify("What's my net worth?")).toBe('net_worth');
    expect(classify('Best performer?')).toBe('performance');
    expect(classify('Should I rebalance?')).toBe('rebalance');
    expect(classify('How is DOGE doing?')).toBe('price');
    expect(classify('show my alerts')).toBe('list_alerts');
    expect(classify('hello')).toBe('help');
  });
});

describe('benchmark maths', () => {
  it('computes max drawdown from peak', () => {
    expect(maxDrawdownPct([100, 120, 90, 110])).toBe(-25);
    expect(maxDrawdownPct([100, 101, 102])).toBe(0);
  });
});
