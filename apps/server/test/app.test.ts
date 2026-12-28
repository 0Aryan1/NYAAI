import { describe, expect, it } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import { ApiError, HealthResponse, LiveResponse } from '@nyaai/shared';
import { createApp } from '../src/app.ts';
import { parseConfig } from '../src/config.ts';

const config = parseConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://u:p@localhost:1/x',
  REDIS_URL: 'redis://localhost:1',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY_ID: 'k',
  S3_SECRET_ACCESS_KEY: 's',
  SESSION_SECRET: 'a'.repeat(32),
  CSRF_SECRET: 'b'.repeat(32),
});

function app(dbUp: boolean, redisUp: boolean) {
  const pool = {
    query: async () => (dbUp ? { rows: [{ v: '0.8.1' }] } : Promise.reject(new Error('down'))),
  } as unknown as pg.Pool;
  const redis = { ping: async () => (redisUp ? 'PONG' : Promise.reject(new Error('down'))) } as unknown as Redis;
  return createApp({ config, logger: pino({ level: 'silent' }), pool, redis });
}

describe('API skeleton', () => {
  it('reports healthy dependencies', async () => {
    const res = await request(app(true, true)).get('/api/v1/health').expect(200);
    const body = HealthResponse.parse(res.body);
    expect(body).toMatchObject({ status: 'ok', db: 'ok', redis: 'ok', pgvector: '0.8.1' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('reports a down dependency with 503', async () => {
    const res = await request(app(true, false)).get('/api/v1/health').expect(503);
    expect(res.body).toMatchObject({ status: 'degraded', redis: 'down' });
  });

  it('answers the liveness check without touching the database or Redis', async () => {
    let touched = 0;
    const pool = {
      query: async () => {
        touched++;
        return { rows: [] };
      },
    } as unknown as pg.Pool;
    const redis = {
      ping: async () => {
        touched++;
        return 'PONG';
      },
    } as unknown as Redis;
    const live = createApp({ config, logger: pino({ level: 'silent' }), pool, redis });
    const res = await request(live).get('/api/v1/health/live').expect(200);
    expect(LiveResponse.parse(res.body).status).toBe('ok');
    expect(touched).toBe(0);
  });

  it('answers the liveness check even when the database is down', async () => {
    await request(app(false, false)).get('/api/v1/health/live').expect(200);
  });

  it('returns unknown routes in the standard error shape with the request id as traceId', async () => {
    const res = await request(app(true, true))
      .get('/api/v1/auth/nope')
      .set('x-request-id', 'trace-12345678')
      .expect(404);
    const body = ApiError.parse(res.body);
    expect(body.error).toMatchObject({ code: 'NOT_FOUND', traceId: 'trace-12345678' });
  });

  it('everything but health and sign-in needs a signed-in user, listed or not', async () => {
    const res = await request(app(true, true)).get('/api/v1/nope').expect(401);
    expect(ApiError.parse(res.body).error.code).toBe('NOT_SIGNED_IN');
    await request(app(true, true)).get('/api/v1/library/search').expect(401);
  });

  it('sets security headers', async () => {
    const res = await request(app(true, true)).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
