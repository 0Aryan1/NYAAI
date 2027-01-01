/**
 * Library loads ask Claude live only when told to (owner, 2027-01-02): by default their labels and opinion checks wait
 * for a batch at half price, and a command that can only ask Claude now refuses without --live.
 */
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { loadAdapters } from '../scripts/load-adapters.ts';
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
  E2E_FAKE_AI: 'true', // a Claude stand-in exists, so only the switch decides
});
/** Any database call fails loudly: the refusal must come before the load touches anything. */
const library = {
  query: async () => {
    throw new Error('database reached');
  },
  connect: async () => {
    throw new Error('database reached');
  },
} as unknown as pg.Pool;
const ctx = { usage: async () => {} } as never;
const relabel = (live?: boolean) =>
  loadAdapters(config, { library }, live ? { live } : {}).relabel!.handler({ sourceId: 'x' } as never, ctx);

describe('library loads and Claude', () => {
  it('by default, a command that can only ask Claude now refuses and names the batch', async () => {
    await expect(relabel()).rejects.toMatchObject({ code: 'NOT_LIVE', message: expect.stringMatching(/--batch/) });
  });

  it('with --live it goes ahead (and reaches the database)', async () => {
    await expect(relabel(true)).rejects.toThrow('database reached');
  });
});
