import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConfigError, CONFIG_KEYS, missingProviderKeys, parseConfig } from '../src/config.ts';

const base = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://nyaai_app:x@localhost:54329/nyaai',
  REDIS_URL: 'redis://localhost:63799',
  S3_BUCKET: 'nyaai-dev',
  S3_ACCESS_KEY_ID: 'k',
  S3_SECRET_ACCESS_KEY: 's',
  SESSION_SECRET: 'a'.repeat(32),
  CSRF_SECRET: 'b'.repeat(32),
};

describe('config', () => {
  it('parses a minimal development environment with defaults', () => {
    const c = parseConfig(base);
    expect(c.API_PORT).toBe(4000);
    expect(c.MODEL_CHECKER).toBe('claude-haiku-5-5');
    expect(c.CONCURRENCY_BUILD).toBe(3);
    expect(c.JUDGMENT_UPLOAD_MAX_MB).toBe(50);
    expect(missingProviderKeys(c)).toEqual(['ANTHROPIC_API_KEY', 'VOYAGE_API_KEY', 'INDIAN_KANOON_TOKEN']);
  });

  it("reads a host's PORT when API_PORT is not set, the proxy hops, and the all-in-one role", () => {
    expect(parseConfig({ ...base, PORT: '10000' }).API_PORT).toBe(10000);
    expect(parseConfig({ ...base, PORT: '10000', API_PORT: '4100' }).API_PORT).toBe(4100);
    expect(parseConfig(base).TRUST_PROXY).toBe(1);
    expect(parseConfig({ ...base, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(() => parseConfig({ ...base, TRUST_PROXY: '9' })).toThrow(ConfigError);
    expect(parseConfig({ ...base, APP_ROLE: 'all' }).APP_ROLE).toBe('all');
  });

  it('names the missing variable', () => {
    const { DATABASE_URL: _omit, ...rest } = base;
    try {
      parseConfig(rest);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).problems.join()).toContain('DATABASE_URL');
    }
  });

  it('rejects short secrets', () => {
    expect(() => parseConfig({ ...base, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/);
  });

  it('allows DEV_LOGIN only in development', () => {
    expect(parseConfig({ ...base, DEV_LOGIN: 'true' }).DEV_LOGIN).toBe(true);
    expect(() => parseConfig({ ...base, NODE_ENV: 'production', DEV_LOGIN: 'true' })).toThrow(/DEV_LOGIN/);
    expect(() => parseConfig({ ...base, NODE_ENV: 'production', GOOGLE_SKIP_HD_CHECK: 'true' })).toThrow(
      /GOOGLE_SKIP_HD_CHECK/,
    );
    expect(parseConfig({ ...base, GOOGLE_SKIP_HD_CHECK: 'true' }).GOOGLE_SKIP_HD_CHECK).toBe(true);
  });

  it('requires provider keys and Google sign-in in production', () => {
    expect(() => parseConfig({ ...base, NODE_ENV: 'production' })).toThrow(/ANTHROPIC_API_KEY[\s\S]*GOOGLE_CLIENT_ID/);
  });

  it('needs someone who may sign in, in production: an email list or a domain', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      ANTHROPIC_API_KEY: 'a',
      VOYAGE_API_KEY: 'v',
      INDIAN_KANOON_TOKEN: 'k',
      GOOGLE_CLIENT_ID: 'g',
      GOOGLE_CLIENT_SECRET: 's',
    };
    expect(() => parseConfig(prod)).toThrow(/ALLOWED_EMAILS or ALLOWED_EMAIL_DOMAINS is required/);
    expect(parseConfig({ ...prod, ALLOWED_EMAILS: 'Teacher@Gmail.com, x@outlook.com' }).ALLOWED_EMAILS).toEqual([
      'teacher@gmail.com',
      'x@outlook.com',
    ]);
    expect(parseConfig({ ...prod, ADMIN_EMAILS: 'boss@gmail.com' }).PILOT_COLLEGE_NAME).toBe('NYAAI Pilot');
    expect(parseConfig({ ...prod, ALLOWED_EMAIL_DOMAINS: 'cnlu.ac.in' }).ALLOWED_EMAILS).toEqual([]);
  });

  it('splits comma lists', () => {
    expect(parseConfig({ ...base, FEATURE_FLAGS: 'coach, web_search' }).FEATURE_FLAGS).toEqual(['coach', 'web_search']);
  });

  it('every variable it reads is documented in .env.example', () => {
    const example = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
    const documented = new Set([...example.matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
    expect(CONFIG_KEYS.filter((k) => !documented.has(k))).toEqual([]);
  });
});
