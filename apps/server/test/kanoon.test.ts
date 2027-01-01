import { describe, expect, it } from 'vitest';
import { createKanoon, KanoonError } from '../src/services/kanoon/index.ts';

const ok = () =>
  new Response(JSON.stringify({ docs: [{ tid: 1, title: 'A vs B on 1 January, 1990', publishdate: '1990-01-01' }] }), {
    status: 200,
  });

function client(
  answers: (() => Response | Promise<Response>)[],
  spacing?: { now: () => number; minIntervalMs: number },
) {
  let calls = 0;
  const waits: number[] = [];
  const usage: unknown[] = [];
  const k = createKanoon(
    {
      token: 't',
      fetchImpl: (async () => {
        const a = answers[Math.min(calls++, answers.length - 1)]!;
        return a();
      }) as typeof fetch,
      sleep: async (ms) => void waits.push(ms),
      ...(spacing ?? { minIntervalMs: 0 }),
    },
    async (u) => void usage.push(u),
  );
  return { k, calls: () => calls, waits, usage };
}

describe('Indian Kanoon client', () => {
  it('asks again after a dropped connection or a server error, and logs one paid call', async () => {
    const dropped = () => Promise.reject(new TypeError('fetch failed'));
    const c = client([dropped, () => new Response('busy', { status: 503 }), ok]);
    expect((await c.k.search('a b'))[0]?.tid).toBe(1);
    expect(c.calls()).toBe(3);
    expect(c.waits).toEqual([2000, 4000]);
    expect(c.usage).toHaveLength(1);
  });

  it('keeps to one request a second, across clients too', async () => {
    let t = 1_000_000;
    const spacing = { now: () => t, minIntervalMs: 1000 };
    const a = client([ok], spacing);
    const b = client([ok], spacing);
    await a.k.search('x'); // first: no wait
    await a.k.search('y'); // same instant: waits a second
    t += 300;
    await b.k.search('z'); // another client, 300 ms later: waits for the slot after that
    expect(a.waits).toEqual([1000]);
    expect(b.waits).toEqual([1700]);
  });

  it('waits longer on a rate limit', async () => {
    const c = client([() => new Response('slow down', { status: 429 }), ok]);
    await c.k.search('a');
    expect(c.waits).toEqual([30_000]);
  });

  it('does not ask again when the answer is final (a bad request), and gives up after four tries', async () => {
    const bad = client([() => new Response('no', { status: 403 })]);
    await expect(bad.k.search('a')).rejects.toBeInstanceOf(KanoonError);
    expect(bad.calls()).toBe(1);
    const down = client([() => Promise.reject(new TypeError('fetch failed'))]);
    await expect(down.k.search('a')).rejects.toThrow(/fetch failed/);
    expect(down.calls()).toBe(4);
    expect(down.usage).toHaveLength(0);
  });
});
