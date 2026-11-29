/**
 * Configuration (LLD §2, §15.4): every setting comes from the environment, parsed once at start-up.
 * A missing or malformed value stops the process with a message naming the variable.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));
const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');
/** A comma list of email addresses, lower-cased (compared with the email Google gives, also lower-cased). */
const emails = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

/** Provider keys: required in production, warned about in development, ignored in tests. */
const PROVIDER_KEYS = ['ANTHROPIC_API_KEY', 'VOYAGE_API_KEY', 'INDIAN_KANOON_TOKEN'] as const;

const Schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /** Which process this is: the API, the worker, or both in one (a single small server, `main.all.ts`). */
    APP_ROLE: z.enum(['api', 'worker', 'all']).default('api'),
    /** The API's port; hosts that set `PORT` (Render, Heroku-style) are read too. */
    API_PORT: z.coerce.number().int().positive().default(4000),
    /**
     * How many proxies sit in front of the API (Express `trust proxy`): 1 locally and behind one load balancer; 2 behind
     * a CDN and a reverse proxy (Cloudflare, then Caddy). Rate limits use the visitor's IP only when this is right.
     */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(1),
    WEB_ORIGIN: z.url().default('http://localhost:5173'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    DATABASE_URL: z.url(),
    DATABASE_URL_WORKER: optional,
    DATABASE_URL_LIBRARY: optional,
    REDIS_URL: z.url(),

    S3_ENDPOINT: optional,
    S3_REGION: z.string().default('ap-south-1'),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),

    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    ALLOWED_EMAIL_DOMAINS: csv,
    /**
     * Sign-in by email list (the pilot): any Google account whose email is on one of these lists may sign in, whatever
     * its domain. The editor and admin lists also give those roles (checked at every sign-in); everyone else listed is a
     * teacher. Their accounts belong to the pilot college (PILOT_COLLEGE_NAME), made at the first sign-in.
     */
    ALLOWED_EMAILS: emails,
    LIBRARY_EDITOR_EMAILS: emails,
    ADMIN_EMAILS: emails,
    PILOT_COLLEGE_NAME: z.string().trim().min(2).max(120).default('NYAAI Pilot'),
    DEV_LOGIN: bool,
    /** Development only: accept Google accounts without a Workspace `hd` claim (e.g. Gmail) for local testing. */
    GOOGLE_SKIP_HD_CHECK: bool,
    /** Browser journeys (E2E) only: a scripted fake Claude and Voyage, no outside lookups. Never in production. */
    E2E_FAKE_AI: bool,
    /** Requests per minute per teacher (LLD §17.4: 60). Raised only for the browser journeys, which click faster than people. */
    RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).max(10_000).default(60),
    /** Sign-in attempts per minute per IP (LLD §17.4: 5). Raised only for the browser journeys. */
    SIGNIN_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(10_000).default(5),
    /** BullMQ key prefix: the E2E run uses its own, so a developer's worker never takes its jobs. */
    QUEUE_PREFIX: z
      .string()
      .regex(/^[a-z0-9_-]{1,20}$/)
      .default('bull'),

    /** Request bodies: JSON, and the judgment PDFs the library editor uploads (her notes have their own limit). */
    JSON_BODY_LIMIT: z
      .string()
      .regex(/^\d+(kb|mb)$/)
      .default('1mb'),
    JUDGMENT_UPLOAD_MAX_MB: z.coerce.number().int().min(1).max(200).default(50),

    /** Database pool sizes per process. */
    DB_POOL_API: z.coerce.number().int().min(1).max(100).default(10),
    DB_POOL_WORKER: z.coerce.number().int().min(1).max(100).default(8),
    DB_POOL_LIBRARY: z.coerce.number().int().min(1).max(100).default(4),

    /** Worker: jobs run at once per queue, and how long a job may hold its lock before BullMQ thinks it stalled. */
    CONCURRENCY_BUILD: z.coerce.number().int().min(1).max(50).default(3),
    CONCURRENCY_RESEARCH: z.coerce.number().int().min(1).max(50).default(2),
    CONCURRENCY_LEARN: z.coerce.number().int().min(1).max(50).default(2),
    CONCURRENCY_CHECK: z.coerce.number().int().min(1).max(50).default(8),
    CONCURRENCY_INGEST: z.coerce.number().int().min(1).max(50).default(4),
    JOB_LOCK_MS: z.coerce.number().int().min(10_000).default(120_000),
    /**
     * Each job's time limit, in minutes. When it is reached the work stops (finished parts stay saved) and the job
     * is retried; builds and research runs resume where they stopped. A normal build takes 2–4 minutes.
     */
    BUILD_TIMEOUT_MIN: z.coerce.number().min(1).max(60).default(8),
    RESEARCH_TIMEOUT_MIN: z.coerce.number().min(1).max(60).default(4),
    LEARN_TIMEOUT_MIN: z.coerce.number().min(1).max(30).default(3),
    INGEST_TIMEOUT_MIN: z.coerce.number().min(2).max(60).default(10),
    /** Inside a lecture build or research run: the most time spent looking up missing sources, per part. */
    LOOKUP_BUDGET_MS: z.coerce.number().int().min(5_000).default(120_000),

    /** Outside calls: the longest one AI request or one storage request may take. */
    ANTHROPIC_TIMEOUT_MS: z.coerce.number().int().min(10_000).default(300_000),
    S3_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(60_000),
    /** Provider addresses: empty means the provider's public address (set only for a proxy or a test double). */
    KANOON_BASE_URL: optional,
    VOYAGE_BASE_URL: optional,
    PERPLEXITY_BASE_URL: optional,
    INDIA_CODE_BASE_URL: optional,
    ESCR_BASE_URL: optional,

    SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
    CSRF_SECRET: z.string().min(32, 'must be at least 32 characters'),

    ANTHROPIC_API_KEY: optional,
    MODEL_WRITER: z.string().default('claude-sonnet-5-5'),
    MODEL_CHECKER: z.string().default('claude-haiku-5-5'),
    VOYAGE_API_KEY: optional,
    VOYAGE_EMBED_MODEL: z.string().default('voyage-law-2'),
    VOYAGE_RERANK_MODEL: z.string().default('rerank-2.5'),
    /** Relevance pass mark for a search source. 0.6 from the 2026-11-29 retrieval run (docs/memory.md). */
    RERANK_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.6),
    /** Largest Voyage embedding request in tokens; set ~8000 while the account is on reduced (no-card) limits. */
    VOYAGE_MAX_BATCH_TOKENS: z.coerce.number().int().positive().default(60_000),
    INDIAN_KANOON_TOKEN: optional,
    KANOON_CACHE_DAYS: z.coerce.number().int().positive().default(30),
    PERPLEXITY_API_KEY: optional,
    WEB_ALLOWLIST: csv,

    /** Reserved, not wired yet (week 2+): read so that a value set now is checked, unused until then. */
    COHERE_API_KEY: optional,
    LANGFUSE_HOST: optional,
    LANGFUSE_PUBLIC_KEY: optional,
    LANGFUSE_SECRET_KEY: optional,
    SENTRY_DSN: optional,

    /** Week-2 features that ship dark; the web app reads the list from GET /me. */
    FEATURE_FLAGS: csv,
  })
  .superRefine((env, ctx) => {
    if (env.DEV_LOGIN && env.NODE_ENV !== 'development') {
      ctx.addIssue({ code: 'custom', path: ['DEV_LOGIN'], message: 'is allowed only when NODE_ENV=development' });
    }
    if (env.E2E_FAKE_AI && env.NODE_ENV === 'production') {
      ctx.addIssue({ code: 'custom', path: ['E2E_FAKE_AI'], message: 'is never allowed in production' });
    }
    if (env.GOOGLE_SKIP_HD_CHECK && env.NODE_ENV !== 'development') {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_SKIP_HD_CHECK'],
        message: 'is allowed only when NODE_ENV=development',
      });
    }
    if (env.NODE_ENV === 'production') {
      for (const key of PROVIDER_KEYS) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'is required in production' });
      }
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['GOOGLE_CLIENT_ID'],
          message: 'Google sign-in is required in production',
        });
      }
      // Someone must be able to sign in: a list of emails, or a college's domain.
      const listed = env.ALLOWED_EMAILS.length + env.LIBRARY_EDITOR_EMAILS.length + env.ADMIN_EMAILS.length;
      if (env.ALLOWED_EMAIL_DOMAINS.length === 0 && listed === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['ALLOWED_EMAILS'],
          message: 'or ALLOWED_EMAIL_DOMAINS is required in production (who may sign in)',
        });
      }
    }
  });

export type Config = z.infer<typeof Schema>;

/** Every variable the server reads (the docs test checks each one is in .env.example). */
export const CONFIG_KEYS = Object.keys(Schema.shape) as (keyof Config)[];

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/** Parses an env record. Pure, so it is testable without touching process.env. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  const result = Schema.safeParse({ ...env, API_PORT: env.API_PORT ?? env.PORT });
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`));
  }
  return result.data;
}

/** Provider keys that are missing (for the development start-up warning). */
export function missingProviderKeys(config: Config): string[] {
  return PROVIDER_KEYS.filter((k) => !config[k]);
}

/** Loads the repo-root .env (if present) and parses process.env, exiting with a clear message on failure. */
export function loadConfig(): Config {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  try {
    process.loadEnvFile(path.join(root, '.env'));
  } catch {
    /* no .env file: rely on the real environment */
  }
  try {
    return parseConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}
