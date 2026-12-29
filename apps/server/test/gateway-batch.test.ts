/**
 * The gateway's batch path (library step 10): a batch carries the same request as an online call, one prompt and
 * model per batch, valid ids only; each result is validated against its schema, logged at half price, and a failure
 * is reported, never thrown. The SDK is replaced by a stand-in; nothing is sent or billed.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PROMPTS, type PromptDefinition } from '@nyaai/prompts';
import { BATCH_PRICE, costMicroUsd, createBatchGateway, GatewayError } from '../src/services/llm-gateway/index.ts';
import type { UsageRow } from '../src/services/usage/index.ts';

const Schema = z.object({ labels: z.array(z.object({ id: z.string(), role: z.string() })) });
const usageBlock = {
  input_tokens: 2000,
  output_tokens: 200,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
};
const message = (text: string, stop = 'end_turn') => ({
  model: 'claude-haiku-5-5',
  content: [{ type: 'text', text }],
  stop_reason: stop,
  usage: usageBlock,
});

function fake(results: unknown[]) {
  const sent: { custom_id: string; params: Record<string, unknown> }[][] = [];
  const client = {
    messages: {
      batches: {
        create: async (body: { requests: { custom_id: string; params: Record<string, unknown> }[] }) => {
          sent.push(body.requests);
          return { id: 'msgbatch_1', processing_status: 'in_progress' };
        },
        retrieve: async () => ({
          processing_status: 'ended',
          request_counts: { processing: 0, succeeded: 2, errored: 1, canceled: 0, expired: 0 },
        }),
        results: async () =>
          (async function* () {
            yield* results;
          })(),
      },
    },
  } as unknown as NonNullable<Parameters<typeof createBatchGateway>[0]['client']>;
  return { client, sent };
}

const item = (customId: string, prompt: PromptDefinition = PROMPTS['labeller.roles']) => ({
  customId,
  request: { prompt, schema: Schema, task: `label ${customId}` },
});

describe('LLM gateway: batches (step 10)', () => {
  it('sends the online request for each item, on the prompt’s model', async () => {
    const f = fake([]);
    const g = createBatchGateway({ lightModel: 'claude-haiku-5-5', heavyModel: 'claude-sonnet-5-5', client: f.client });
    await expect(g.submit([item('lbl-1'), item('lbl-2')])).resolves.toEqual({
      id: 'msgbatch_1',
      model: 'claude-haiku-5-5',
    });
    expect(f.sent[0]!.map((r) => r.custom_id)).toEqual(['lbl-1', 'lbl-2']);
    expect(f.sent[0]![0]!.params).toMatchObject({
      model: 'claude-haiku-5-5',
      system: [{ type: 'text', text: PROMPTS['labeller.roles'].system }],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'label lbl-1' }] }],
      output_config: { format: { type: 'json_schema' }, effort: PROMPTS['labeller.roles'].effort },
    });
  });

  it('refuses an empty batch, two prompts in one batch, and bad or repeated ids', async () => {
    const g = createBatchGateway({ lightModel: 'h', heavyModel: 's', client: fake([]).client });
    await expect(g.submit([])).rejects.toBeInstanceOf(GatewayError);
    await expect(g.submit([item('a'), item('b', PROMPTS['research.gaps'])])).rejects.toThrow('one prompt per batch');
    await expect(g.submit([item('a'), item('a')])).rejects.toThrow(/unique/);
    await expect(g.submit([item('has space')])).rejects.toThrow(/unique/);
  });

  it('validates each result, logs it at half price, and reports failures without throwing', async () => {
    const f = fake([
      {
        custom_id: 'lbl-2',
        result: { type: 'succeeded', message: message('{"labels":[{"id":"p1","role":"holding"}]}') },
      },
      { custom_id: 'lbl-1', result: { type: 'succeeded', message: message('{"labels": "not a list"}') } },
      {
        custom_id: 'lbl-3',
        result: { type: 'errored', error: { type: 'error', error: { type: 'overloaded_error', message: 'busy' } } },
      },
      { custom_id: 'lbl-4', result: { type: 'expired' } },
      { custom_id: 'lbl-5', result: { type: 'succeeded', message: message('{"labels":[]}', 'refusal') } },
    ]);
    const g = createBatchGateway({ lightModel: 'claude-haiku-5-5', heavyModel: 's', client: f.client });
    const usage: UsageRow[] = [];
    const out = [];
    for await (const r of g.results(
      'msgbatch_1',
      Schema,
      { ...PROMPTS['labeller.roles'] },
      async (u) => void usage.push(u),
    ))
      out.push(r);
    const half = Math.ceil(costMicroUsd('claude-haiku-5-5', usageBlock) * BATCH_PRICE);
    expect(out).toEqual([
      { customId: 'lbl-2', kind: 'ok', data: { labels: [{ id: 'p1', role: 'holding' }] }, costMicroUsd: half },
      {
        customId: 'lbl-1',
        kind: 'failed',
        reason: 'schema',
        detail: 'reply did not match its schema',
        costMicroUsd: half,
      },
      { customId: 'lbl-3', kind: 'failed', reason: 'errored', detail: 'overloaded_error: busy', costMicroUsd: 0 },
      { customId: 'lbl-4', kind: 'failed', reason: 'expired', detail: 'expired', costMicroUsd: 0 },
      { customId: 'lbl-5', kind: 'failed', reason: 'refusal', detail: 'declined', costMicroUsd: half },
    ]);
    // Billed replies only, each at the batch price, traced to its batch and request.
    expect(usage.map((u) => [u.costMicroUsd, u.traceId, u.promptId])).toEqual([
      [half, 'batch:msgbatch_1:lbl-2', 'labeller.roles'],
      [half, 'batch:msgbatch_1:lbl-1', 'labeller.roles'],
      [half, 'batch:msgbatch_1:lbl-5', 'labeller.roles'],
    ]);
    expect(await g.status('msgbatch_1')).toMatchObject({ status: 'ended', succeeded: 2, errored: 1 });
  });
});
