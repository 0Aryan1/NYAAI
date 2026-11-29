/**
 * The library editor confirms the leading cases of each topic (concept_links, kind leading_case; HLD D28, LIB-1).
 *   GET    /library/topics?show=unconfirmed|all             topics with their leading cases
 *   POST   /library/topics/:conceptId/cases/:sourceId/confirm  she confirms the link (who and when are kept)
 *   DELETE /library/topics/:conceptId/cases/:sourceId/confirm  undo a confirmation
 *   DELETE /library/topics/:conceptId/cases/:sourceId          not this topic: the link is removed
 *   POST   /library/topics/:conceptId/cases/:sourceId          put a removed link back (unconfirmed)
 * A confirmed link makes the case must-cover in lectures on the topic; Explore shows it without the grey chip.
 *
 * Topic coverage and editing (LLD /library/concepts, ConceptEditor):
 *   GET    /library/topics/coverage?subject=&q=             a page of topics, weakest first, with ratings' totals
 *   POST   /library/concepts                                a new topic (201)
 *   PATCH  /library/concepts/:id                            rename, subject, other names
 *   POST   /library/concepts/:id/sections                   a section of a law text becomes a key section
 *   DELETE /library/concepts/:id/sections/:chunkId          unlink a key section
 *   POST   /library/concepts/:id/cases/:sourceId            a judgment she chose becomes a confirmed leading case
 */
import express from 'express';
import { z } from 'zod';
import { AddKeySection, SaveConcept, SavedConcept, TopicCases, TopicCoverage, TopicCoverageQuery } from '@nyaai/shared';
import { requireRole } from '../middleware/auth.ts';
import { keysetFrom } from '../lib/page.ts';
import { confirmLink, listTopicCases, removeLink, restoreLink, unconfirmLink } from '../services/topics/review.ts';
import {
  addKeySection,
  addLeadingCase,
  createConcept,
  removeKeySection,
  topicCoverage,
  updateConcept,
} from '../services/topics/coverage.ts';

const Id = z.uuid();

export function topicsReviewRouter() {
  const r = express.Router();
  r.use(['/library/topics', '/library/concepts'], requireRole('library_editor'));

  r.get('/library/topics/coverage', async (req, res) => {
    const query = TopicCoverageQuery.parse(req.query);
    const page = keysetFrom(req.query, { default: 50, max: 100 });
    res.json(TopicCoverage.parse(await req.db!((c) => topicCoverage(c, query, page))));
  });

  r.post('/library/concepts', async (req, res) => {
    const body = SaveConcept.parse(req.body);
    const conceptId = await req.db!((c) => createConcept(c, body));
    res.status(201).json(SavedConcept.parse({ conceptId }));
  });

  r.patch('/library/concepts/:id', async (req, res) => {
    const id = Id.parse(req.params.id);
    const body = SaveConcept.parse(req.body);
    await req.db!((c) => updateConcept(c, id, body));
    res.status(204).end();
  });

  r.post('/library/concepts/:id/sections', async (req, res) => {
    const id = Id.parse(req.params.id);
    const body = AddKeySection.parse(req.body);
    await req.db!((c) => addKeySection(c, id, body));
    res.status(204).end();
  });

  r.delete('/library/concepts/:id/sections/:chunkId', async (req, res) => {
    const id = Id.parse(req.params.id);
    const chunkId = Id.parse(req.params.chunkId);
    await req.db!((c) => removeKeySection(c, id, chunkId));
    res.status(204).end();
  });

  r.post('/library/concepts/:id/cases/:sourceId', async (req, res) => {
    const id = Id.parse(req.params.id);
    const sourceId = Id.parse(req.params.sourceId);
    await req.db!((c) => addLeadingCase(c, id, sourceId));
    res.status(204).end();
  });

  r.get('/library/topics', async (req, res) => {
    const show = z.enum(['unconfirmed', 'all']).catch('unconfirmed').parse(req.query.show);
    const page = keysetFrom(req.query, { default: 50, max: 100 });
    res.json(TopicCases.parse(await req.db!((c) => listTopicCases(c, show, page))));
  });

  const link = (req: express.Request) => ({
    concept: Id.parse(req.params.conceptId),
    source: Id.parse(req.params.sourceId),
  });

  r.post('/library/topics/:conceptId/cases/:sourceId/confirm', async (req, res) => {
    const { concept, source } = link(req);
    await req.db!((c) => confirmLink(c, concept, source));
    res.status(204).end();
  });

  r.delete('/library/topics/:conceptId/cases/:sourceId/confirm', async (req, res) => {
    const { concept, source } = link(req);
    await req.db!((c) => unconfirmLink(c, concept, source));
    res.status(204).end();
  });

  r.post('/library/topics/:conceptId/cases/:sourceId', async (req, res) => {
    const { concept, source } = link(req);
    await req.db!((c) => restoreLink(c, concept, source));
    res.status(204).end();
  });

  r.delete('/library/topics/:conceptId/cases/:sourceId', async (req, res) => {
    const { concept, source } = link(req);
    await req.db!((c) => removeLink(c, concept, source));
    res.status(204).end();
  });

  return r;
}
