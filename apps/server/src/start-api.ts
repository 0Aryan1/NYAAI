/**
 * The API: opens the database pool, Redis and the queues, and serves the Express app (`app.ts`) with the real outside
 * services. Started alone by `main.api.ts`, or with the worker by `main.all.ts`. Returns how to stop it.
 */
import { Queue } from 'bullmq';
import type { Logger } from 'pino';
import { createPool } from '@nyaai/db';
import { missingProviderKeys, type Config } from './config.ts';
import { createRedis } from './redis.ts';
import { createApp } from './app.ts';
import type {
  BuildJobData,
  CheckJobData,
  IngestJobData,
  LearnJobData,
  OpsJobData,
  ResearchJobData,
} from './jobs/queues.ts';
import { gatewayFrom, storageFrom, voyageFrom } from './services/factory/index.ts';

export interface Running {
  /** Stops taking work and closes every connection it opened. */
  stop: () => Promise<void>;
}

export function startApi(config: Config, logger: Logger): Running {
  const pool = createPool(config.DATABASE_URL, config.DB_POOL_API);
  const redis = createRedis(config.REDIS_URL);
  const queue = <T>(name: string) =>
    new Queue<T>(name, { connection: createRedis(config.REDIS_URL), prefix: config.QUEUE_PREFIX });
  const queues = {
    ingest: queue<IngestJobData>('ingest'),
    build: queue<BuildJobData>('build'),
    learn: queue<LearnJobData>('learn'),
    check: queue<CheckJobData>('check'),
    ops: queue<OpsJobData>('ops'),
    research: queue<ResearchJobData>('research'),
  };

  const missing = missingProviderKeys(config);
  if (missing.length) logger.warn({ missing }, 'provider keys not set; AI and lookup features will be unavailable');
  if (config.DEV_LOGIN) logger.warn('DEV_LOGIN is on (development only)');

  const server = createApp({
    config,
    logger,
    pool,
    redis,
    queues,
    storage: storageFrom(config),
    search: {
      voyage: config.VOYAGE_API_KEY ? (usage) => voyageFrom(config, usage) : null,
      gateway: gatewayFrom(config),
      minScore: config.RERANK_MIN_SCORE,
    },
  }).listen(config.API_PORT, () => {
    logger.info(`API listening on http://localhost:${config.API_PORT}/api/v1`);
  });

  return {
    async stop() {
      // New requests are refused; those in flight (and open event streams) are given a moment, then closed.
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        setTimeout(() => {
          server.closeAllConnections();
          resolve();
        }, 5_000).unref();
      });
      await Promise.allSettled([pool.end(), redis.quit(), ...Object.values(queues).map((q) => q.close())]);
    },
  };
}
