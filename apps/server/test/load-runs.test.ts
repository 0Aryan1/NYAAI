/**
 * The logbook's small rules (library step 12): the short code kept for an error, and what a worker job reports for
 * its run (an outcome word and the works it wrote; a duplicate counted as skipped).
 */
import { describe, expect, it } from 'vitest';
import { errorCode } from '../src/services/ingest/runs.ts';
import { jobOutcome } from '../src/jobs/ingest.ts';
import { JobTimeoutError } from '../src/jobs/deadline.ts';
import { chunkHashes } from '../src/services/ingest/judgment-pdf.ts';

describe('errorCode', () => {
  it('keeps a code the error names, else its HTTP status, else its kind', () => {
    expect(errorCode(Object.assign(new Error('x'), { code: 'NO_KEY' }))).toBe('NO_KEY');
    expect(errorCode(new JobTimeoutError('INGEST_TIMEOUT', 1000))).toBe('INGEST_TIMEOUT');
    expect(errorCode(Object.assign(new Error('x'), { status: 429 }))).toBe('HTTP_429');
    expect(errorCode(Object.assign(new Error('x'), { code: 'econnreset' }))).toBe('FAILED');
    const named = new Error('x');
    named.name = 'AlreadyHeldError';
    expect(errorCode(named)).toBe('AlreadyHeldError');
    expect(errorCode('a string')).toBe('FAILED');
  });
});

describe('jobOutcome', () => {
  it('reports the works a job wrote', () => {
    expect(jobOutcome('ingest.kanoon', { tid: 5 }, { sourceId: 's1', status: 'provisional' })).toEqual({
      outcome: 'provisional',
      sourceIds: [null, 's1'],
      skipped: false,
    });
    expect(
      jobOutcome('ingest.lookup', { gapId: 'g' }, { state: 'loaded', loadedSourceIds: ['a', 'b'] }).sourceIds,
    ).toEqual([null, undefined, 'a', 'b']); // empty entries are dropped when the run stores them
    expect(jobOutcome('ingest.finish', { sourceId: 's2' }, { status: 'live' }).sourceIds).toEqual(['s2', undefined]);
  });

  it('counts a duplicate as skipped', () => {
    expect(jobOutcome('ingest.source', { sourceId: 's3' }, { kind: 'duplicate', duplicateOf: 's0' })).toMatchObject({
      outcome: 'duplicate',
      skipped: true,
    });
  });
});

describe('chunkHashes', () => {
  it('tells a repeated paragraph apart by its place (a table printed twice in one judgment)', () => {
    const chunks = [
      { seq: 1, header: 'X › para 6', text: '6. Loss of Amenities of Life 1,00,000/-' },
      { seq: 2, header: 'X › para 7', text: '7. Other text' },
      { seq: 3, header: 'X › para 6', text: '6. Loss of Amenities of Life 1,00,000/-' },
    ];
    const h = chunkHashes(chunks, (c) => c.header);
    expect(new Set(h.values()).size).toBe(3);
    // The first copy keeps the plain hash, so judgments loaded before keep theirs.
    expect(h.get(chunks[0]!)).toBe(chunkHashes([chunks[0]!], (c) => c.header).get(chunks[0]!));
  });
});
