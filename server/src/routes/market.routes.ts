import { Router } from 'express';
import { z } from 'zod';
import { CHART_INTERVALS, getCandles } from '../services/chart.service.js';
import { priceAggregator } from '../services/priceAggregator.service.js';
import { asyncHandler } from '../utils/errors.js';

export const marketRouter = Router();

/** Latest quotes for the ticker ribbon (served from the aggregator cache, never straight from CoinGecko). */
marketRouter.get('/tickers', (_req, res) => {
  res.json({ quotes: priceAggregator.getQuotes(), status: priceAggregator.getStatus() });
});

const candleQuery = z.object({ interval: z.enum(CHART_INTERVALS).default('24H') });

marketRouter.get(
  '/:coinId/candles',
  asyncHandler(async (req, res) => {
    const { interval } = candleQuery.parse(req.query);
    res.json(await getCandles(String(req.params.coinId), interval));
  }),
);
