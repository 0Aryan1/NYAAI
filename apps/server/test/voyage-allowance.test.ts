/**
 * The Voyage token allowance (decision 2026-12-30): every embedding request reserves an over-estimate before it is
 * sent, so a shared cap is never passed, even with requests at once; a request that does not fit is split smaller;
 * and when nothing more fits the client refuses with LIMIT_REACHED (a run then stops, its item waiting).
 */
import { describe, expect, it } from 'vitest';
import { AllowanceReachedError, TokenAllowance, createVoyage } from '../src/services/voyage/index.ts';

/** A stand-in Voyage: one token for every 3.4 characters (as measured), and a record of each request's size. */
function fakeVoyage(allowance: TokenAllowance) {
  const requests: number[] = [];
  const fetchImpl = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { input: string[] };
    const tokens = Math.ceil(body.input.reduce((n, t) => n + t.length, 0) / 3.4);
    requests.push(body.input.length);
    await new Promise((r) => setTimeout(r, 5));
    return new Response(
      JSON.stringify({
        data: body.input.map((_, index) => ({ index, embedding: Array.from({ length: 1024 }, () => 0) })),
        usage: { total_tokens: tokens },
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  const voyage = createVoyage(
    {
      apiKey: 'test',
      embedModel: 'voyage-law-2',
      rerankModel: 'rerank-2.5',
      embedPricePerM: 0.12,
      rerankPricePerM: 0.05,
      fetchImpl,
      allowance,
    },
    async () => {},
  );
  return { voyage, requests };
}

const paragraph = (n: number) => `Paragraph ${n}. ${'The court considered the question at length. '.repeat(20)}`;

describe('the Voyage token allowance', () => {
  it('embeds while the allowance lasts, then refuses without passing it', async () => {
    const allowance = new TokenAllowance(2_000);
    const { voyage } = fakeVoyage(allowance);
    const texts = Array.from({ length: 30 }, (_, i) => paragraph(i)); // about 8,000 tokens in all
    await expect(voyage.embed(texts, 'document', 'embed.library')).rejects.toBeInstanceOf(AllowanceReachedError);
    expect(allowance.used).toBeGreaterThan(0);
    expect(allowance.used).toBeLessThanOrEqual(2_000);
    await expect(voyage.embed([paragraph(99)], 'document', 'embed.library')).rejects.toMatchObject({
      code: 'LIMIT_REACHED',
    });
  });

  it('splits a request that does not fit, getting close to the cap', async () => {
    const one = TokenAllowance.estimate([paragraph(0)]);
    const allowance = new TokenAllowance(one * 3 + 10);
    const { voyage, requests } = fakeVoyage(allowance);
    const vectors = await voyage.embed(
      Array.from({ length: 3 }, (_, i) => paragraph(i)),
      'document',
      'embed.library',
    );
    expect(vectors).toHaveLength(3);
    expect(requests).toEqual([3]); // fits whole
    // Four more do not fit in what is left; nothing is sent that could pass it.
    await expect(
      voyage.embed(
        Array.from({ length: 4 }, (_, i) => paragraph(i)),
        'document',
        'embed.library',
      ),
    ).rejects.toBeInstanceOf(AllowanceReachedError);
    expect(allowance.used).toBeLessThanOrEqual(allowance.max);
  });

  it('holds with many requests at once (one shared allowance)', async () => {
    const allowance = new TokenAllowance(5_000);
    const { voyage } = fakeVoyage(allowance);
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) => voyage.embed([paragraph(i), paragraph(i + 100)], 'document', 'x')),
    );
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    expect(results.some((r) => r.status === 'rejected')).toBe(true);
    expect(allowance.used).toBeLessThanOrEqual(5_000);
    expect(allowance.left()).toBeGreaterThanOrEqual(0);
  });

  it('a client without an allowance is unlimited', async () => {
    const { voyage } = fakeVoyage(undefined as unknown as TokenAllowance);
    expect(await voyage.embed([paragraph(1)], 'query', 'x')).toHaveLength(1);
  });
});
