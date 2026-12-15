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

  it('does not turn questions or non-price numbers into alerts (review regression)', () => {
    expect(parseAlert('Tell me how ETH did over the last 7 days')).toBeNull();
    expect(parseAlert('Alert me if BTC drops 5%')).toBeNull();
    expect(parseAlert('alert me if BTC drops below 90k in the next 24h')).toMatchObject({ direction: 'below', targetPrice: 90_000 });
    expect(parseAlert('Alert me if BTC climbs back above 100k after this dip')).toMatchObject({ direction: 'above', targetPrice: 100_000 });
    expect(parseAlert('let me know when SOL hits 80')).toMatchObject({ coin: { id: 'solana' }, direction: null, targetPrice: 80 });
  });

  it('extracts trades', () => {
    expect(parseTrade('Buy 0.5 SOL')).toMatchObject({ side: 'buy', quantity: 0.5, coin: { id: 'solana' } });
    expect(parseTrade('sold 2 eth at 1500')).toMatchObject({ side: 'sell', quantity: 2, coin: { id: 'ethereum' }, priceUsd: 1500 });
    expect(parseTrade('should I buy?')).toBeNull();
  });

  it('handles k suffixes and "@ price", and ignores hypotheticals (review regression)', () => {
    expect(parseTrade('Buy 1k DOGE')).toMatchObject({ side: 'buy', quantity: 1000, coin: { id: 'dogecoin' } });
    expect(parseTrade('Bought 2 ETH @ 3000')).toMatchObject({ quantity: 2, priceUsd: 3000 });
    expect(parseTrade('Should I buy 2 ETH?')).toBeNull();
    expect(parseTrade('If I sold 1 BTC what would my net worth be')).toBeNull();
  });

  it('second review: dollar amounts, "for" totals, partial decimals', () => {
    expect(parseTrade('buy 500 usd of sol')).toBeNull();
    expect(parseTrade('bought 2 ETH for 7000')).toMatchObject({ quantity: 2, priceUsd: 3500 });
    expect(parseTrade('sold 2 eth at 1500')).toMatchObject({ priceUsd: 1500 });
    expect(parseAlert('Alert me if BTC goes above 1.5%')).toBeNull();
    expect(parseAlert('Alert me if ETH rises over 2.5 percent')).toBeNull();
    expect(parseAlert('Alert me if ETH goes above 2500.')).toMatchObject({ direction: 'above', targetPrice: 2500 });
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
