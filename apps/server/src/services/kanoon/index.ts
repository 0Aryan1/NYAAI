/**
 * Indian Kanoon API (HLD D25: used for gaps; texts kept as its terms allow, `library_terms`, migration 0041).
 * Queries are built only from a teacher's own words or a library editor's input, never from retrieved text, so
 * a planted instruction in a document can't send anything out (LLD §17.6 rule 2).
 */
import type { KanoonDoc } from '@nyaai/legal';
import type { UsageSink } from '../usage/index.ts';
import { stripTags } from '@nyaai/legal';
import { ExternalServiceError } from '../../errors.ts';
import { kanoonCallMicroUsd } from '../pricing/index.ts';

export interface KanoonConfig {
  token: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Cost per call in micro-USD, for the usage log; by default Kanoon's price list (services/pricing). */
  searchCostMicroUsd?: number;
  docCostMicroUsd?: number;
  /** Waits between attempts and for the next free slot (tests pass a fake). */
  sleep?: (ms: number) => Promise<void>;
  /** The clock for the request spacing (tests pass a fake). */
  now?: () => number;
  /** Least time between two requests; Kanoon's limit by default. Tests pass 0. */
  minIntervalMs?: number;
}

/**
 * Kanoon's API allows one request a second (owner, 2027-01-02). Every request, first tries and retries alike, takes
 * the next free slot on one schedule shared by every client in the process: loads running side by side, and the
 * lookup inside a lecture build, together never ask faster than that.
 */
export const KANOON_MIN_INTERVAL_MS = 1000;
let nextSlot = 0;

async function waitForSlot(now: () => number, sleep: (ms: number) => Promise<void>, interval: number) {
  if (interval <= 0) return;
  const t = now();
  const slot = Math.max(t, nextSlot);
  nextSlot = slot + interval;
  if (slot > t) await sleep(slot - t);
}

/** Attempts per request: a dropped connection, a rate limit (429) or a server error (5xx) is tried again after a pause;
 * any other answer is final. Seen 2027-01-01: Kanoon closed the connection after about 140 quick searches. */
const MAX_ATTEMPTS = 4;
const RATE_LIMIT_WAIT_MS = 30_000;

export interface KanoonHit {
  tid: number;
  title: string;
  publishdate: string | null;
  docsource: string | null;
  docsize: number | null;
}

export interface Kanoon {
  search(query: string, opts?: { doctypes?: string; page?: number }): Promise<KanoonHit[]>;
  doc(tid: number): Promise<KanoonDoc>;
}

export class KanoonError extends ExternalServiceError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super('Indian Kanoon', message);
    this.name = 'KanoonError';
  }
}

export function createKanoon(cfg: KanoonConfig, usage: UsageSink): Kanoon {
  const base = cfg.baseUrl ?? 'https://api.indiankanoon.org';
  const doFetch = cfg.fetchImpl ?? fetch;

  const sleep = cfg.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = cfg.now ?? Date.now;
  const interval = cfg.minIntervalMs ?? KANOON_MIN_INTERVAL_MS;

  async function post<T>(path: string, purpose: string, cost: number): Promise<T> {
    const name = path.split('?')[0];
    let res: Response;
    for (let attempt = 0; ; attempt++) {
      const last = attempt === MAX_ATTEMPTS - 1;
      await waitForSlot(now, sleep, interval);
      try {
        res = await doFetch(`${base}${path}`, {
          method: 'POST',
          headers: { authorization: `Token ${cfg.token}`, accept: 'application/json' },
          signal: AbortSignal.timeout(90_000),
        });
      } catch (err) {
        // The connection dropped or timed out: nothing was answered, so asking again is safe.
        if (last) throw new KanoonError(`Indian Kanoon ${name} failed: ${(err as Error).message}`, 0);
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      if (res.ok || last || (res.status !== 429 && res.status < 500)) break;
      await sleep(res.status === 429 ? RATE_LIMIT_WAIT_MS : 2000 * 2 ** attempt);
    }
    if (!res.ok) throw new KanoonError(`Indian Kanoon ${name} failed: HTTP ${res.status}`, res.status);
    const body = (await res.json()) as T & { errmsg?: string };
    if (body.errmsg) throw new KanoonError(`Indian Kanoon: ${body.errmsg}`, 200);
    await usage({ provider: 'indian_kanoon', purpose, units: 1, costMicroUsd: cost });
    return body;
  }

  return {
    async search(query, opts = {}) {
      const q = opts.doctypes ? `${query} doctypes:${opts.doctypes}` : query;
      const r = await post<{
        docs?: { tid: number; title: string; publishdate?: string; docsource?: string; docsize?: number }[];
      }>(
        `/search/?formInput=${encodeURIComponent(q)}&pagenum=${opts.page ?? 0}`,
        'kanoon.search',
        cfg.searchCostMicroUsd ?? kanoonCallMicroUsd('search'),
      );
      return (r.docs ?? []).map((d) => ({
        tid: d.tid,
        title: stripTags(d.title),
        publishdate: d.publishdate ?? null,
        docsource: d.docsource ?? null,
        docsize: typeof d.docsize === 'number' ? d.docsize : null,
      }));
    },
    async doc(tid) {
      return post<KanoonDoc>(`/doc/${tid}/`, 'kanoon.doc', cfg.docCostMicroUsd ?? kanoonCallMicroUsd('document'));
    },
  };
}
