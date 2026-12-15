import { z } from 'zod';
import { findCoin } from '../config/env.js';
import { alertsRepo, type AlertDirection } from '../repositories/alerts.repo.js';
import { AppError } from '../utils/errors.js';
import { priceAggregator, type MarketQuote } from './priceAggregator.service.js';

export const createAlertSchema = z.object({
  asset: z.string().min(1),
  direction: z.enum(['above', 'below']),
  targetPrice: z.number().positive('Target price must be greater than 0'),
  sourceText: z.string().max(500).optional(),
});

export const isConditionMet = (direction: AlertDirection, price: number, target: number) =>
  direction === 'above' ? price >= target : price <= target;

export async function listAlerts(userId: number) {
  return alertsRepo.findByUser(userId);
}

export async function createAlert(userId: number, input: z.infer<typeof createAlertSchema>) {
  const { asset, direction, targetPrice, sourceText } = createAlertSchema.parse(input);
  const coin = findCoin(asset);
  if (!coin) throw new AppError(404, `Unknown asset "${asset}"`);
  // Simulated fallback prices are not real market data: never fire alerts on them.
  const quote = priceAggregator.getQuote(coin.id);
  const livePrice = quote && !quote.simulated ? quote.priceUsd : null;
  const alert = await alertsRepo.create(userId, coin.id, direction, targetPrice, sourceText ?? null);
  // If the condition already holds, trigger immediately instead of waiting for the next poll.
  if (livePrice != null && isConditionMet(direction, livePrice, targetPrice)) {
    await alertsRepo.markTriggered(alert.id, livePrice);
    return { alert: { ...alert, status: 'triggered' as const, triggeredPrice: livePrice, triggeredAt: new Date().toISOString() }, livePrice, triggeredImmediately: true };
  }
  return { alert, livePrice, triggeredImmediately: false };
}

/** Alert engine: registered as a Price Aggregation Service listener, runs after every 60 s poll. */
export async function evaluateAlerts(quotes: Map<string, MarketQuote>): Promise<void> {
  if (priceAggregator.getStatus().source === 'simulated') return; // only real prices may trigger alerts
  const active = await alertsRepo.findActive();
  for (const alert of active) {
    const quote = quotes.get(alert.assetId);
    const price = quote && !quote.simulated ? quote.priceUsd : undefined;
    if (price != null && isConditionMet(alert.direction, price, alert.targetPrice) && (await alertsRepo.markTriggered(alert.id, price))) {
      console.log(`[alerts] #${alert.id} ${alert.symbol} ${alert.direction} ${alert.targetPrice} triggered at ${price}`);
    }
  }
}
