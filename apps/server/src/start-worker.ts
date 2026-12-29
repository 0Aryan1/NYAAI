/**
 * The worker: the queues' processors (ingest, build, research, learn, check, ops) and the scheduler. Started alone by
 * `main.worker.ts`, or with the API by `main.all.ts`. A setting it cannot work without is a `WorkerConfigError`, so the
 * caller says what is missing and stops. Returns how to stop it.
 */
import { Queue, Worker } from 'bullmq';
import type { Logger } from 'pino';
import { createPool } from '@nyaai/db';
import { missingProviderKeys, type Config } from './config.ts';
import { createRedis } from './redis.ts';
import { ingestBackoff } from './jobs/queues.ts';
import { TIMEZONE } from './lib/time.ts';
import { opsProcessor } from './jobs/ops.ts';
import { researchProcessor } from './jobs/research.ts';
import { ingestProcessor } from './jobs/ingest.ts';
import {
  gatewayFrom,
  indiaCodeFrom,
  kanoonFrom,
  storageFrom,
  voyageFrom,
  webSearchFrom,
} from './services/factory/index.ts';
import { usageSink } from './services/usage/index.ts';
import { buildProcessor } from './jobs/build.ts';
import { learnProcessor } from './jobs/learn.ts';
import { checkProcessor } from './jobs/check.ts';
import { createGapLookup } from './services/lookup/index.ts';
import type { Running } from './start-api.ts';

/** A setting the worker cannot run without. */
export class WorkerConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerConfigError';
  }
}

export async function startWorker(config: Config, logger: Logger): Promise<Running> {
  if (!config.DATABASE_URL_LIBRARY)
    throw new WorkerConfigError('DATABASE_URL_LIBRARY is required by the worker (shared library ingestion).');
  if (!config.VOYAGE_API_KEY && !config.E2E_FAKE_AI)
    throw new WorkerConfigError('VOYAGE_API_KEY is required by the worker (search indexing).');
  if (!config.DATABASE_URL_WORKER)
    throw new WorkerConfigError('DATABASE_URL_WORKER is required by the worker (jobs acting for a teacher).');

  const missing = missingProviderKeys(config);
  if (missing.length)
    logger.warn({ missing }, 'provider keys not set; jobs that need them will fail until added to .env');
  if (!config.ANTHROPIC_API_KEY) logger.warn('ANTHROPIC_API_KEY is not set: lecture builds are off');

  const connection = createRedis(config.REDIS_URL);
  const library = createPool(config.DATABASE_URL_LIBRARY, config.DB_POOL_LIBRARY);
  const worker = createPool(config.DATABASE_URL_WORKER, config.DB_POOL_WORKER);
  const storage = storageFrom(config);
  const libraryUsage = usageSink(library, { collegeId: 'global', ownerId: null });
  const gateway = gatewayFrom(config);
  const lookup = createGapLookup({
    library,
    storage,
    voyage: voyageFrom(config, libraryUsage),
    gateway,
    usage: libraryUsage,
    embedModel: config.VOYAGE_EMBED_MODEL,
    // E2E: no outside lookups (Kanoon, India Code, web): the journeys run on the library as it is.
    kanoon: config.INDIAN_KANOON_TOKEN && !config.E2E_FAKE_AI ? kanoonFrom(config, libraryUsage) : null,
    indiaCode: config.E2E_FAKE_AI ? null : indiaCodeFrom(config),
    web: config.E2E_FAKE_AI ? null : webSearchFrom(config, libraryUsage),
    cacheDays: config.KANOON_CACHE_DAYS,
    budgetMs: config.LOOKUP_BUDGET_MS, // inside a lecture build: at most this long looking up sources per part
  });
  const conn = () => ({ connection: createRedis(config.REDIS_URL), prefix: config.QUEUE_PREFIX });

  const opsQueue = new Queue('ops', { connection, prefix: config.QUEUE_PREFIX });
  const workers = [
    ...(gateway
      ? [
          new Worker(
            'build',
            buildProcessor({
              worker,
              logPool: worker,
              gateway,
              voyageFor: (u) => voyageFrom(config, u),
              lookup,
              publisher: connection,
              minScore: config.RERANK_MIN_SCORE,
              logger,
              timeoutMs: config.BUILD_TIMEOUT_MIN * 60_000,
            }),
            { ...conn(), concurrency: config.CONCURRENCY_BUILD, lockDuration: config.JOB_LOCK_MS },
          ),
          new Worker(
            'research',
            researchProcessor({
              worker,
              logPool: worker,
              gateway,
              voyageFor: (u) => voyageFrom(config, u),
              lookup,
              minScore: config.RERANK_MIN_SCORE,
              logger,
              timeoutMs: config.RESEARCH_TIMEOUT_MIN * 60_000,
            }),
            { ...conn(), concurrency: config.CONCURRENCY_RESEARCH, lockDuration: config.JOB_LOCK_MS },
          ),
          new Worker(
            'learn',
            learnProcessor({ worker, gateway, logger, timeoutMs: config.LEARN_TIMEOUT_MIN * 60_000 }),
            {
              ...conn(),
              concurrency: config.CONCURRENCY_LEARN,
            },
          ),
          new Worker('check', checkProcessor({ worker, gateway, logger }), {
            ...conn(),
            concurrency: config.CONCURRENCY_CHECK,
          }),
        ]
      : []),
    new Worker('ops', opsProcessor({ logger, worker, storage }), { ...conn(), concurrency: 1 }),
    new Worker(
      'ingest',
      ingestProcessor({
        library,
        storage,
        publisher: connection,
        logger,
        voyage: voyageFrom(config, libraryUsage),
        gateway: gatewayFrom(config),
        kanoon: config.INDIAN_KANOON_TOKEN && !config.E2E_FAKE_AI ? kanoonFrom(config, libraryUsage) : null,
        indiaCode: config.E2E_FAKE_AI ? null : indiaCodeFrom(config),
        web: config.E2E_FAKE_AI ? null : webSearchFrom(config, libraryUsage),
        usage: libraryUsage,
        embedModel: config.VOYAGE_EMBED_MODEL,
        cacheDays: config.KANOON_CACHE_DAYS,
        worker,
        voyageFor: (u) => voyageFrom(config, u),
        kanoonFor: (u) => (config.INDIAN_KANOON_TOKEN && !config.E2E_FAKE_AI ? kanoonFrom(config, u) : null),
        minScore: config.RERANK_MIN_SCORE,
        timeoutMs: config.INGEST_TIMEOUT_MIN * 60_000,
      }),
      {
        ...conn(),
        concurrency: config.CONCURRENCY_INGEST,
        settings: { backoffStrategy: (attemptsMade: number) => ingestBackoff(attemptsMade) },
      },
    ),
  ];
  for (const w of workers) {
    w.on('completed', (job) => logger.info({ job: job.name, id: job.id }, 'job completed'));
    w.on('failed', (job, err) =>
      logger.error({ job: job?.name, id: job?.id, attempt: job?.attemptsMade, err }, 'job failed'),
    );
  }

  // Scheduler (HLD §3): repeatable jobs live in the worker. Nightly checks (02:00 IST) arrive in week 2.
  await opsQueue.upsertJobScheduler(
    'ops.usage_rollup',
    { pattern: '0 * * * *', tz: TIMEZONE },
    { name: 'ops.usage_rollup' },
  );
  await opsQueue.add(
    'ops.ping',
    { requestedAt: new Date().toISOString() },
    { removeOnComplete: 100, removeOnFail: 100 },
  );
  logger.info('worker started; ops.ping queued');

  return {
    async stop() {
      // Each processor finishes (or hands back) the job it holds before its connection closes.
      await Promise.allSettled(workers.map((w) => w.close()));
      await opsQueue.close();
      await Promise.allSettled([library.end(), worker.end(), connection.quit()]);
    },
  };
}
