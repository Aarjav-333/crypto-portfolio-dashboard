import cors from 'cors';
import express from 'express';
import { dbMode } from './db/pool.js';
import { alertsRouter } from './routes/alerts.routes.js';
import { chatRouter } from './routes/chat.routes.js';
import { marketRouter } from './routes/market.routes.js';
import { portfolioRouter, rebalanceRouter } from './routes/portfolio.routes.js';
import { config } from './config/env.js';
import { coingeckoCooldown } from './services/coingecko.client.js';
import { priceAggregator } from './services/priceAggregator.service.js';
import { errorMiddleware } from './utils/errors.js';

export function createApp() {
  const app = express();
  // Only the dashboard's own origin may call the API from a browser (no auth in this single-user demo).
  app.use(cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) =>
    res.json({ status: 'ok', db: dbMode, prices: priceAggregator.getStatus(), coingeckoCooldownSec: coingeckoCooldown(), assistant: config.assistant.llmEnabled ? 'claude' : 'rules' }),
  );
  app.use('/api/market', marketRouter);
  app.use('/api/portfolio', portfolioRouter);
  app.use('/api/rebalance', rebalanceRouter);
  app.use('/api/alerts', alertsRouter);
  app.use('/api/chat', chatRouter);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorMiddleware);
  return app;
}
