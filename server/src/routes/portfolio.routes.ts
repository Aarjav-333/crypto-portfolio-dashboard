import { Router } from 'express';
import { config } from '../config/env.js';
import { benchmarkQuerySchema, getBenchmark } from '../services/benchmark.service.js';
import { getValuation, recordTrade, tradeSchema } from '../services/portfolio.service.js';
import { getTargetPresets, simulateRebalance } from '../services/rebalance.service.js';
import { asyncHandler } from '../utils/errors.js';

export const portfolioRouter = Router();
const userId = config.demoUserId; // single demo user; swap for auth middleware in a multi-user deployment

portfolioRouter.get('/', asyncHandler(async (_req, res) => res.json(await getValuation(userId))));

/** Historical benchmark: current holdings replayed over 7/30/90 days vs. holding BTC or ETH. */
portfolioRouter.get(
  '/benchmark',
  asyncHandler(async (req, res) => res.json(await getBenchmark(userId, benchmarkQuerySchema.parse(req.query).days))),
);

portfolioRouter.post(
  '/holdings/:assetId/trades',
  asyncHandler(async (req, res) => {
    const trade = await recordTrade(userId, String(req.params.assetId), tradeSchema.parse(req.body));
    res.status(201).json({ trade, portfolio: await getValuation(userId) });
  }),
);

export const rebalanceRouter = Router();

rebalanceRouter.get('/targets', asyncHandler(async (_req, res) => res.json(await getTargetPresets(userId))));

rebalanceRouter.post('/simulate', asyncHandler(async (req, res) => res.json(await simulateRebalance(userId, req.body))));
