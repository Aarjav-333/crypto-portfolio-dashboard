import { createApp } from './app.js';
import { config } from './config/env.js';
import { initDb } from './db/pool.js';
import { evaluateAlerts } from './services/alerts.service.js';
import { warmBenchmarkCache } from './services/benchmark.service.js';
import { priceAggregator } from './services/priceAggregator.service.js';

async function main() {
  await initDb();
  // Alert engine runs on every poll of the Price Aggregation Service.
  priceAggregator.onUpdate(evaluateAlerts);
  await priceAggregator.start();

  createApp().listen(config.port, () => {
    console.log(`[server] listening on http://localhost:${config.port} (poll every ${config.pollIntervalMs / 1000}s)`);
  });
  warmBenchmarkCache(config.demoUserId).catch((err) => console.warn(`[benchmark] warm-up aborted: ${(err as Error).message}`));
}

main().catch((err) => {
  console.error('[server] failed to start', err);
  process.exit(1);
});
