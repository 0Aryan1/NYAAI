/**
 * Library editor review of law texts (Acts and the Constitution) and the removal of any wrong source (LIB-1).
 * The rules live in services/review/law-texts.ts and services/review/index.ts.
 *   GET  /library/law-texts?tab=&q=        a page of Acts and the Constitution (keyset), with each tab's size
 *   GET  /library/law-texts/:id            one law text and its sections
 *   POST /library/law-texts/:id/approve    a text a lookup loaded becomes live
 *   POST /library/law-texts/:id/checked    an official live text has been sampled
 *   POST /library/law-texts/:id/reload     read it again from the stored original (after a reader fix); 202
 *   POST /library/sources/:id/retire       a wrong source leaves the library, with her reason
 *   POST /library/sources/:id/restore      put a removed source back, as not yet reviewed
 *   POST /library/sources/:id/finish       finish again a source left in "processing" (202)
 *   GET  /library/india-code?q=            central Acts on India Code, and whether the library holds each
 *   POST /library/law-texts/india-code     load the Act she chose from India Code (202 + the new source)
 *   GET  /library/overview                 what is waiting on each desk (the library home)
 * "Paste a link" uses POST /library/sources (api/library.ts).
 */
import express from 'express';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import {
  AddFromIndiaCode,
  CreateSourceResponse,
  IndiaCodeCandidates,
  IndiaCodeQuery,
  JobStarted,
  LawText,
  LawTextList,
  LawTextQuery,
  LibraryOverview,
  RetireSource,
} from '@nyaai/shared';
import type { IndiaCode } from '../services/india-code/index.ts';
import { deletePendingSource } from '../services/library-edit/index.ts';
import { AppError } from '../errors.ts';
import { requireRole } from '../middleware/auth.ts';
import { enqueueOrUndo } from '../jobs/enqueue.ts';
import { keysetFrom } from '../lib/page.ts';
import { INGEST_JOB_OPTIONS, type IngestJobData } from '../jobs/queues.ts';
import { restoreSource, retireSource } from '../services/review/index.ts';
import { libraryOverview } from '../services/review/overview.ts';
import {
  addFromIndiaCode,
  approveLawText,
  assertFinishable,
  assertReloadable,
  findOnIndiaCode,
  getLawText,
  listLawTexts,
  markLawTextChecked,
} from '../services/review/law-texts.ts';

const Id = z.uuid();

export function lawTextsRouter(ingestQueue: Queue<IngestJobData> | undefined, indiaCode: IndiaCode | null) {
  const r = express.Router();
  r.use(
    [
      '/library/law-texts',
      '/library/india-code',
      '/library/sources/:id/retire',
      '/library/sources/:id/restore',
      '/library/sources/:id/finish',
      '/library/overview',
    ],
    requireRole('library_editor'),
  );
  const queueOrFail = () => {
    if (!ingestQueue) throw new AppError('SERVICE_UNAVAILABLE', 'Loading is not available right now.');
    return ingestQueue;
  };

  r.get('/library/india-code', async (req, res) => {
    if (!indiaCode) throw new AppError('SERVICE_UNAVAILABLE', 'India Code is not available right now.');
    const { q } = IndiaCodeQuery.parse(req.query);
    res.json(IndiaCodeCandidates.parse(await req.db!((c) => findOnIndiaCode(c, indiaCode, q))));
  });

  r.post('/library/law-texts/india-code', async (req, res) => {
    if (!indiaCode) throw new AppError('SERVICE_UNAVAILABLE', 'India Code is not available right now.');
    const queue = queueOrFail();
    const body = AddFromIndiaCode.parse(req.body);
    const sourceId = await req.db!((c) => addFromIndiaCode(c, indiaCode, body));
    const job = await enqueueOrUndo(
      () =>
        queue.add(
          'ingest.source',
          { sourceId, requestedBy: req.identity!.userId },
          { ...INGEST_JOB_OPTIONS, jobId: `ingest.source-${sourceId}` },
        ),
      () => req.db!((c) => deletePendingSource(c, sourceId)),
      'Loading is not available right now. Try again in a minute.',
      req.log,
    );
    res.status(202).json(CreateSourceResponse.parse({ sourceId, jobId: job.id }));
  });

  r.post('/library/sources/:id/finish', async (req, res) => {
    const queue = queueOrFail();
    const id = Id.parse(req.params.id);
    await req.db!((c) => assertFinishable(c, id));
    // One finishing job per source at a time: a second click while it runs joins the same job.
    const job = await enqueueOrUndo(
      () =>
        queue.add(
          'ingest.finish',
          { sourceId: id, requestedBy: req.identity!.userId },
          { ...INGEST_JOB_OPTIONS, jobId: `ingest.finish-${id}` },
        ),
      async () => {}, // nothing was saved
      'Loading is not available right now. Try again in a minute.',
      req.log,
    );
    res.status(202).json(JobStarted.parse({ jobId: job.id }));
  });

  r.get('/library/overview', async (req, res) => {
    res.json(LibraryOverview.parse(await req.db!((c) => libraryOverview(c))));
  });

  r.get('/library/law-texts', async (req, res) => {
    const query = LawTextQuery.parse(req.query);
    const page = keysetFrom(req.query, { default: 50, max: 100 });
    res.json(LawTextList.parse(await req.db!((c) => listLawTexts(c, query, page))));
  });

  r.get('/library/law-texts/:id', async (req, res) => {
    const id = Id.parse(req.params.id);
    const t = await req.db!((c) => getLawText(c, id));
    if (!t) throw new AppError('NOT_FOUND', 'We could not find that law text.');
    res.json(LawText.parse(t));
  });

  r.post('/library/law-texts/:id/approve', async (req, res) => {
    const id = Id.parse(req.params.id);
    await req.db!((c) => approveLawText(c, id));
    res.status(204).end();
  });

  r.post('/library/law-texts/:id/checked', async (req, res) => {
    const id = Id.parse(req.params.id);
    await req.db!((c) => markLawTextChecked(c, id));
    res.status(204).end();
  });

  r.post('/library/law-texts/:id/reload', async (req, res) => {
    const queue = queueOrFail();
    const id = Id.parse(req.params.id);
    await req.db!((c) => assertReloadable(c, id));
    // The worker splits the stored original again (nothing is fetched) and keeps a not-yet-reviewed text as it is.
    const job = await enqueueOrUndo(
      () =>
        queue.add(
          'ingest.source',
          { sourceId: id, requestedBy: req.identity!.userId },
          { ...INGEST_JOB_OPTIONS, jobId: `ingest.source-${id}-${Date.now()}` },
        ),
      async () => {}, // nothing was saved
      'Loading is not available right now. Try again in a minute.',
      req.log,
    );
    res.status(202).json(JobStarted.parse({ jobId: job.id }));
  });

  r.post('/library/sources/:id/retire', async (req, res) => {
    const id = Id.parse(req.params.id);
    const body = RetireSource.parse(req.body);
    await req.db!((c) => retireSource(c, id, body.reason));
    res.status(204).end();
  });

  r.post('/library/sources/:id/restore', async (req, res) => {
    const id = Id.parse(req.params.id);
    await req.db!((c) => restoreSource(c, id));
    res.status(204).end();
  });

  return r;
}
