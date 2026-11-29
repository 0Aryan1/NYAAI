/**
 * Library editor review of law texts (Acts and the Constitution) and the removal of any wrong source (LIB-1).
 * The rules live in services/review/law-texts.ts and services/review/index.ts.
 *   GET  /library/law-texts                every shared Act and the Constitution, with missing section numbers
 *   GET  /library/law-texts/:id            one law text and its sections
 *   POST /library/law-texts/:id/approve    a text a lookup loaded becomes live
 *   POST /library/law-texts/:id/checked    an official live text has been sampled
 *   POST /library/law-texts/:id/reload     read it again from the stored original (after a reader fix); 202
 *   POST /library/sources/:id/retire       a wrong source leaves the library, with her reason
 *   POST /library/sources/:id/restore      put a removed source back, as not yet reviewed
 */
import express from 'express';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { JobStarted, LawText, LawTextList, RetireSource } from '@nyaai/shared';
import { AppError } from '../errors.ts';
import { requireRole } from '../middleware/auth.ts';
import { enqueueOrUndo } from '../jobs/enqueue.ts';
import { INGEST_JOB_OPTIONS, type IngestJobData } from '../jobs/queues.ts';
import { restoreSource, retireSource } from '../services/review/index.ts';
import {
  approveLawText,
  assertReloadable,
  getLawText,
  listLawTexts,
  markLawTextChecked,
} from '../services/review/law-texts.ts';

const Id = z.uuid();

export function lawTextsRouter(ingestQueue: Queue<IngestJobData> | undefined) {
  const r = express.Router();
  r.use(
    ['/library/law-texts', '/library/sources/:id/retire', '/library/sources/:id/restore'],
    requireRole('library_editor'),
  );

  r.get('/library/law-texts', async (req, res) => {
    res.json(LawTextList.parse(await req.db!((c) => listLawTexts(c))));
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
    if (!ingestQueue) throw new AppError('SERVICE_UNAVAILABLE', 'Loading is not available right now.');
    const id = Id.parse(req.params.id);
    await req.db!((c) => assertReloadable(c, id));
    // The worker splits the stored original again (nothing is fetched) and keeps a not-yet-reviewed text as it is.
    const job = await enqueueOrUndo(
      () =>
        ingestQueue.add(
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
