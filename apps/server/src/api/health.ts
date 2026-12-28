/**
 * Two public checks:
 * - GET /health/live: the process answers, nothing else. Docker's 30-second check and uptime monitors use this one.
 *   It must never touch Postgres: Neon suspends the database after 5 idle minutes, and a check that queried it every
 *   30 s kept it awake around the clock until the free plan's monthly compute ran out (2026-12, docs/memory.md).
 * - GET /health: is the API up, can it reach Postgres and Redis, and which pgvector it has. 200 when all is well,
 *   503 "degraded" when one is down; each probe gives up after 2 s, so a hung dependency never hangs the check.
 *   Run on demand: once at the end of deploy.sh, or by hand.
 */
import { Router } from 'express';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import type { HealthResponse, LiveResponse } from '@nyaai/shared';

const VERSION = process.env.npm_package_version ?? '0.0.0';

async function settle<T>(p: Promise<T>, ms = 2000): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([p, timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function healthRouter(deps: { pool: pg.Pool; redis: Redis }): Router {
  const router = Router();
  router.get('/health/live', (_req, res) => {
    const body: LiveResponse = { status: 'ok', version: VERSION };
    res.json(body);
  });
  router.get('/health', async (_req, res) => {
    const [db, redis] = await Promise.all([
      settle(
        deps.pool.query<{ v: string | null }>(
          "select (select extversion from pg_extension where extname = 'vector') as v",
        ),
      ),
      settle(deps.redis.ping()),
    ]);
    const body: HealthResponse = {
      status: db && redis === 'PONG' ? 'ok' : 'degraded',
      db: db ? 'ok' : 'down',
      redis: redis === 'PONG' ? 'ok' : 'down',
      pgvector: db?.rows[0]?.v ?? null,
      version: VERSION,
    };
    res.status(body.status === 'ok' ? 200 : 503).json(body);
  });
  return router;
}
