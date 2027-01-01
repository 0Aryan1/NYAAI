/**
 * The Express app, built from its dependencies (so tests build it with fakes): security headers, CORS, cookies and
 * JSON limits, request ids and logging, then the routers under /api/v1 behind their gates (public health and sign-in;
 * one signed-in gate with CSRF and rate limits for everything else; one editor gate for /library), and the error
 * handler last.
 */
import { randomUUID } from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import type { Queue } from 'bullmq';
import './http.ts';
import type { Config } from './config.ts';
import type { Logger } from './logger.ts';
import { healthRouter } from './api/health.ts';
import { authRouter } from './api/auth.ts';
import { meRouter } from './api/me.ts';
import { setupRouter } from './api/setup.ts';
import { homeRouter } from './api/home.ts';
import { aboutRouter } from './api/about.ts';
import { libraryRouter } from './api/library.ts';
import { notesRouter } from './api/notes.ts';
import { accountRouter } from './api/account.ts';
import { reportsRouter } from './api/reports.ts';
import { exploreRouter } from './api/explore.ts';
import { topicsReviewRouter } from './api/topics-review.ts';
import { mappingsRouter } from './api/mappings.ts';
import { researchRouter } from './api/research.ts';
import { searchRouter, type SearchApiDeps } from './api/search.ts';
import { errorHandler, notFound } from './middleware/error.ts';
import { requireAuth, requireRole } from './middleware/auth.ts';
import { requireCsrf } from './auth/csrf.ts';
import { teacherLimit } from './middleware/rate-limit.ts';
import { GoogleSignIn } from './auth/google.ts';
import { listsInUse } from './auth/access.ts';
import type {
  BuildJobData,
  CheckJobData,
  IngestJobData,
  LearnJobData,
  OpsJobData,
  ResearchJobData,
} from './jobs/queues.ts';
import { slidesRouter } from './api/slides.ts';
import { coursesRouter } from './api/courses.ts';
import type { Storage } from './services/storage/index.ts';
import { lecturesRouter } from './api/lectures.ts';
import { indiaCodeFrom } from './services/factory/index.ts';
import type { IndiaCode } from './services/india-code/index.ts';
import { lawTextsRouter } from './api/law-texts.ts';
import { reviewRouter } from './api/review.ts';

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

export interface AppDeps {
  config: Config;
  logger: Logger;
  pool: pg.Pool;
  redis: Redis;
  queues?: {
    ingest?: Queue<IngestJobData>;
    build?: Queue<BuildJobData>;
    learn?: Queue<LearnJobData>;
    check?: Queue<CheckJobData>;
    ops?: Queue<OpsJobData>;
    research?: Queue<ResearchJobData>;
  };
  search?: Omit<SearchApiDeps, 'redis'>;
  /** India Code, for the library editor's "Add from India Code" (tests pass a stand-in; null turns it off). */
  indiaCode?: IndiaCode | null;
  /** File storage, for judgment uploads (library editor). */
  storage?: Storage;
}

export function createApp({ config, logger, pool, redis, queues, search, storage, indiaCode }: AppDeps) {
  const app = express();
  const production = config.NODE_ENV === 'production';
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/api/v1/health' || req.url === '/api/v1/health/live' },
    }),
  );
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: config.JSON_BODY_LIMIT }));

  const google =
    config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
      ? new GoogleSignIn(
          config.GOOGLE_CLIENT_ID,
          config.GOOGLE_CLIENT_SECRET,
          `${config.WEB_ORIGIN}/api/v1/auth/google/callback`,
          // The picker is limited to a college's domain only when sign-in is by domain alone, not by email list.
          config.GOOGLE_SKIP_HD_CHECK || listsInUse(config) ? undefined : config.ALLOWED_EMAIL_DOMAINS[0],
          config.SESSION_SECRET,
        )
      : null;

  const v1 = express.Router();
  v1.use(healthRouter({ pool, redis }));
  v1.use(authRouter({ config, pool, redis, google }));
  // Public prefixes end here: an unknown sign-in or health path is "not found", not "sign in first".
  v1.use(['/auth', '/health'], notFound);
  // Everything after this line needs a signed-in user (public routes are only health and sign-in, above): a new
  // router is protected without being listed anywhere. Changes need the CSRF token; each user has a rate limit.
  v1.use(
    requireAuth({ pool, sessionSecret: config.SESSION_SECRET, production }),
    teacherLimit(redis, config.RATE_LIMIT_PER_MIN),
    requireCsrf(config.CSRF_SECRET),
  );
  // The shared library is the library team's: editors (and admins); teachers never reach /library. Routers below
  // narrow it further where only an editor may act (review, topics, mappings, reports).
  v1.use('/library', requireRole('library_editor', 'admin'));
  v1.use(
    meRouter(config),
    accountRouter(queues?.ops, storage),
    setupRouter(),
    homeRouter(),
    aboutRouter(),
    libraryRouter(queues?.ingest, storage, config.JUDGMENT_UPLOAD_MAX_MB),
    notesRouter(queues?.ingest, storage),
    lecturesRouter(queues?.build, queues?.learn),
    reviewRouter(),
    lawTextsRouter(queues?.ingest, indiaCode === undefined ? indiaCodeFrom(config) : indiaCode),
    reportsRouter(),
    topicsReviewRouter(),
    mappingsRouter(queues?.ops),
    researchRouter(queues?.research),
    coursesRouter(queues?.ingest),
    slidesRouter(queues?.check),
  );
  v1.use(
    exploreRouter({
      voyage: search?.voyage ?? null,
      gateway: search?.gateway ?? null,
      minScore: search?.minScore ?? config.RERANK_MIN_SCORE,
    }),
  );
  v1.use(
    searchRouter({
      redis,
      voyage: search?.voyage ?? null,
      gateway: search?.gateway ?? null,
      minScore: search?.minScore ?? config.RERANK_MIN_SCORE,
    }),
  );
  app.use('/api/v1', v1);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
