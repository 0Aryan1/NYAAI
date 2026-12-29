/**
 * LLM gateway (LLD §17.1–17.2): the only module that talks to Claude.
 *
 * - Two tiers: light = MODEL_CHECKER (Haiku), heavy = MODEL_WRITER (Sonnet). The prompt chooses its tier.
 * - Every data-returning call uses JSON-schema structured output (`output_config.format` from a Zod schema),
 *   and the reply is validated again with Zod: a schema shapes the output, it does not make it true.
 * - A light call escalates to heavy after two schema failures, or when the light model is down.
 * - A heavy call is never downgraded: when it is down, the gateway waits and retries.
 * - Every call writes a `usage` row with tokens and cost (integer micro-USD).
 * - Prompt order is stable → variable; a cache breakpoint is set only on blocks long enough to be cached.
 * - Batches (library step 10, `createBatchGateway`): library jobs that can wait (labelling a load's paragraphs) go
 *   through the Message Batches API at half price. Same request, same schema check, usage logged at the batch price;
 *   no escalation inside a batch: a reply that fails its schema is reported failed and the job decides.
 * Day 3 adds the writer/checker prompts, the budget gate and the per-tier cache TTLs.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import type { PromptDefinition, Tier } from '@nyaai/prompts';
import type { UsageSink } from '../usage/index.ts';
import { anthropicPrice } from '../pricing/index.ts';
import { ExternalServiceError } from '../../errors.ts';

/**
 * Prefixes shorter than this are sent without a cache breakpoint. Sonnet 5.5 and Haiku 5.5 cache prefixes of 512
 * tokens or more; ~2,400 characters keeps a margin, so a marker is never a write that cannot be read.
 */
const MIN_CACHE_CHARS = 2_400;
/** At most 4 breakpoints per request; the gateway uses up to 3 (after the system block and after each context block). */
const MAX_BREAKPOINTS = 3;
const HEAVY_RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

export class GatewayError extends ExternalServiceError {
  constructor(
    message: string,
    readonly kind: 'schema' | 'refusal' | 'unavailable' | 'request',
  ) {
    super('The writing and checking service', message);
    this.name = 'GatewayError';
  }
}

export interface GatewayRequest<S extends z.ZodType> {
  prompt: PromptDefinition;
  schema: S;
  /** Cacheable context after the system prompt (teacher block, sources block), stable first. */
  context?: string[];
  /** The variable task for this call. */
  task: string;
  /** Start on heavy (e.g. a high-risk claim is expected). Never used to downgrade. */
  forceHeavy?: boolean;
  traceId?: string;
  /** The job's time limit: when it fires, the call in flight is cancelled and no retry starts. */
  signal?: AbortSignal;
}

export interface GatewayResult<T> {
  data: T;
  model: string;
  tier: Tier;
  escalated: boolean;
}

export interface Gateway {
  run<S extends z.ZodType>(req: GatewayRequest<S>, usage: UsageSink): Promise<GatewayResult<z.infer<S>>>;
}

export interface GatewayConfig {
  apiKey?: string;
  lightModel: string;
  heavyModel: string;
  /** The longest one request may take (ms); the SDK default is 10 minutes. */
  timeoutMs?: number;
  /** Injected in tests. */
  client?: Pick<Anthropic, 'messages'>;
  sleep?: (ms: number) => Promise<void>;
}

const isOutage = (err: unknown) =>
  err instanceof Anthropic.APIConnectionError ||
  err instanceof Anthropic.InternalServerError ||
  (err instanceof Anthropic.APIError && (err.status === 529 || (err.status ?? 0) >= 500));

export function costMicroUsd(
  model: string,
  u: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
  },
): number {
  const p = anthropicPrice(model);
  const input = u.input_tokens + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0);
  return Math.ceil(input * p.in + u.output_tokens * p.out); // $/M tokens = µ$/token
}

/** The parts every request is built from: the system block, the user content with cache breakpoints, the schema. */
function requestParts(req: Pick<GatewayRequest<z.ZodType>, 'prompt' | 'schema' | 'context' | 'task'>) {
  // Cache breakpoints (LLD §17.1): the cache is a prefix match, so a marker after a block caches everything up to
  // it. Mark the end of the context (the part shared by the writer, the repair and the second check) and, before
  // it, the system + teacher prefix (shared by every part of a build) — each only when the prefix up to it is
  // long enough to be cached at all. 5-minute entries: a build's calls start seconds apart.
  const blocks = [req.prompt.system, ...(req.context ?? [])];
  let prefix = 0;
  const marked = new Set<number>();
  blocks.forEach((b, i) => {
    prefix += b.length;
    if (prefix >= MIN_CACHE_CHARS && i > 0) marked.add(i);
  });
  // Keep the last markers (the longest prefixes are the most valuable), within the limit.
  const keep = new Set([...marked].slice(-MAX_BREAKPOINTS));
  const cc = (i: number) => (keep.has(i) ? { cache_control: { type: 'ephemeral' as const } } : {});
  const system: Anthropic.TextBlockParam[] = [{ type: 'text', text: req.prompt.system }];
  const content: Anthropic.TextBlockParam[] = [
    ...(req.context ?? []).map((text, j) => ({ type: 'text' as const, text, ...cc(j + 1) })),
    { type: 'text', text: req.task },
  ];

  // The JSON schema goes to the API; the reply is validated here, not inside the SDK, so a reply that breaks a
  // rule (a line too long) is logged and paid for once and then retried as a schema failure, never a crash.
  const { schema: jsonSchema } = zodOutputFormat(req.schema);
  return { system, content, jsonSchema };
}

/** The Messages API request for one call, as sent online or inside a batch. */
function messageParams(
  req: Pick<GatewayRequest<z.ZodType>, 'prompt' | 'schema' | 'context' | 'task'>,
  model: string,
): Anthropic.MessageCreateParamsNonStreaming {
  const { system, content, jsonSchema } = requestParts(req);
  return {
    model,
    max_tokens: req.prompt.maxOutputTokens + 2_000, // room for adaptive thinking on top of the answer cap
    system,
    messages: [{ role: 'user', content }],
    output_config: { format: { type: 'json_schema', schema: jsonSchema }, effort: req.prompt.effort },
  };
}

export function createGateway(cfg: GatewayConfig): Gateway {
  const client =
    cfg.client ??
    new Anthropic({ apiKey: cfg.apiKey, maxRetries: 2, ...(cfg.timeoutMs ? { timeout: cfg.timeoutMs } : {}) });
  const sleep = cfg.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  /** A retry wait that ends at once when the job's time is up. */
  const wait = (ms: number, signal?: AbortSignal) =>
    signal
      ? Promise.race([
          sleep(ms),
          new Promise<never>((_, reject) => {
            if (signal.aborted) reject(signal.reason);
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
        ])
      : sleep(ms);
  const modelFor = (tier: Tier) => (tier === 'heavy' ? cfg.heavyModel : cfg.lightModel);

  return {
    async run(req, usage) {
      let tier: Tier = req.forceHeavy ? 'heavy' : req.prompt.tier;
      let escalated = req.forceHeavy === true && req.prompt.tier === 'light';
      let schemaFailures = 0;
      let heavyOutages = 0;

      for (;;) {
        req.signal?.throwIfAborted();
        const model = modelFor(tier);
        let response;
        try {
          response = await client.messages.create(
            messageParams(req, model),
            req.signal ? { signal: req.signal } : undefined,
          );
        } catch (err) {
          // The job's time is up: not an outage, not a bad request. Stop here.
          if (req.signal?.aborted) throw req.signal.reason;
          if (isOutage(err) || err instanceof Anthropic.RateLimitError) {
            if (tier === 'light' && !(err instanceof Anthropic.RateLimitError)) {
              tier = 'heavy'; // light down → heavy (cost may rise; accuracy never drops)
              escalated = true;
              continue;
            }
            const delay = HEAVY_RETRY_DELAYS_MS[heavyOutages++];
            if (delay === undefined) throw new GatewayError(`${model} unavailable after retries`, 'unavailable');
            await wait(delay, req.signal); // heavy down → wait; never fall back to light
            continue;
          }
          throw new GatewayError(err instanceof Error ? err.message : String(err), 'request');
        }

        await usage({
          provider: 'anthropic',
          model,
          purpose: req.prompt.id,
          promptId: req.prompt.id,
          promptVersion: req.prompt.version,
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
          cacheWriteTokens: response.usage.cache_creation_input_tokens ?? undefined,
          cacheReadTokens: response.usage.cache_read_input_tokens ?? undefined,
          tier,
          escalated,
          costMicroUsd: costMicroUsd(model, response.usage),
          traceId: req.traceId,
        });

        if (response.stop_reason === 'refusal') throw new GatewayError(`${model} declined the request`, 'refusal');
        let parsed: unknown = null;
        if (response.stop_reason !== 'max_tokens') {
          const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = null;
          }
        }
        const valid = parsed == null ? null : req.schema.safeParse(parsed);
        if (valid?.success) return { data: valid.data, model, tier, escalated };

        schemaFailures++;
        if (tier === 'light' && schemaFailures >= 2) {
          tier = 'heavy';
          escalated = true;
          schemaFailures = 0;
          continue;
        }
        if (tier === 'heavy' && schemaFailures >= 2)
          throw new GatewayError(`${req.prompt.id}: reply did not match its schema`, 'schema');
      }
    },
  };
}

/** The same gateway, with every call stopped by `signal` (a job's time limit), unless a call brings its own. */
export function withSignal(gateway: Gateway, signal: AbortSignal): Gateway {
  return { run: (req, usage) => gateway.run({ ...req, signal: req.signal ?? signal }, usage) };
}

/* ------------------------------------------------------------------------------------------ batches (step 10) */

/** The Message Batches API bills every token at half the online price. */
export const BATCH_PRICE = 0.5;
/** Anthropic's rule for a batch request's id. */
const CUSTOM_ID = /^[a-zA-Z0-9_-]{1,64}$/;

export interface BatchItem {
  /** Unique within the batch; how its result is found (results come back in any order). */
  customId: string;
  request: Pick<GatewayRequest<z.ZodType>, 'prompt' | 'schema' | 'context' | 'task'>;
}

export interface BatchStatus {
  status: 'in_progress' | 'canceling' | 'ended';
  processing: number;
  succeeded: number;
  errored: number;
  canceled: number;
  expired: number;
}

export type BatchOutcome<T> =
  | { customId: string; kind: 'ok'; data: T; costMicroUsd: number }
  | {
      customId: string;
      kind: 'failed';
      reason: 'schema' | 'refusal' | 'errored' | 'canceled' | 'expired';
      detail: string;
      costMicroUsd: number;
    };

/** Library jobs that can wait, at half price (Message Batches API). One prompt per batch, so one model and tier. */
export interface BatchGateway {
  submit(items: BatchItem[]): Promise<{ id: string; model: string }>;
  status(id: string): Promise<BatchStatus>;
  /** Each result, validated against `schema`, with a usage row written for every reply that was billed. */
  results<S extends z.ZodType>(
    id: string,
    schema: S,
    meta: Pick<PromptDefinition, 'id' | 'version'> & { tier: Tier },
    usage: UsageSink,
  ): AsyncGenerator<BatchOutcome<z.infer<S>>>;
}

export function createBatchGateway(cfg: GatewayConfig): BatchGateway {
  const client =
    cfg.client ??
    new Anthropic({ apiKey: cfg.apiKey, maxRetries: 2, ...(cfg.timeoutMs ? { timeout: cfg.timeoutMs } : {}) });
  return {
    async submit(items) {
      if (!items.length) throw new GatewayError('a batch needs at least one request', 'request');
      const prompt = items[0]!.request.prompt;
      if (items.some((i) => i.request.prompt.id !== prompt.id || i.request.prompt.version !== prompt.version))
        throw new GatewayError('one prompt per batch', 'request');
      const ids = new Set(items.map((i) => i.customId));
      if (ids.size !== items.length || items.some((i) => !CUSTOM_ID.test(i.customId)))
        throw new GatewayError('batch request ids must be unique, 1-64 letters, digits, - or _', 'request');
      const model = prompt.tier === 'heavy' ? cfg.heavyModel : cfg.lightModel;
      try {
        const batch = await client.messages.batches.create({
          requests: items.map((i) => ({ custom_id: i.customId, params: messageParams(i.request, model) })),
        });
        return { id: batch.id, model };
      } catch (err) {
        if (isOutage(err) || err instanceof Anthropic.RateLimitError)
          throw new GatewayError(
            `batch not accepted: ${err instanceof Error ? err.message : String(err)}`,
            'unavailable',
          );
        throw new GatewayError(err instanceof Error ? err.message : String(err), 'request');
      }
    },

    async status(id) {
      const b = await client.messages.batches.retrieve(id);
      return { status: b.processing_status, ...b.request_counts };
    },

    async *results(id, schema, meta, usage) {
      for await (const r of await client.messages.batches.results(id)) {
        const customId = r.custom_id;
        if (r.result.type !== 'succeeded') {
          const detail =
            r.result.type === 'errored'
              ? `${r.result.error.error.type}: ${r.result.error.error.message}`
              : r.result.type;
          yield { customId, kind: 'failed', reason: r.result.type, detail, costMicroUsd: 0 };
          continue;
        }
        const message = r.result.message;
        const cost = Math.ceil(costMicroUsd(message.model, message.usage) * BATCH_PRICE);
        await usage({
          provider: 'anthropic',
          model: message.model,
          purpose: meta.id,
          promptId: meta.id,
          promptVersion: meta.version,
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
          cacheWriteTokens: message.usage.cache_creation_input_tokens ?? undefined,
          cacheReadTokens: message.usage.cache_read_input_tokens ?? undefined,
          tier: meta.tier,
          escalated: false,
          costMicroUsd: cost,
          traceId: `batch:${id}:${customId}`,
        });
        if (message.stop_reason === 'refusal') {
          yield { customId, kind: 'failed', reason: 'refusal', detail: 'declined', costMicroUsd: cost };
          continue;
        }
        let parsed: unknown = null;
        if (message.stop_reason !== 'max_tokens')
          try {
            parsed = JSON.parse(message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''));
          } catch {
            parsed = null;
          }
        const valid = parsed == null ? null : schema.safeParse(parsed);
        if (valid?.success) yield { customId, kind: 'ok', data: valid.data, costMicroUsd: cost };
        else
          yield {
            customId,
            kind: 'failed',
            reason: 'schema',
            detail: message.stop_reason === 'max_tokens' ? 'reply cut off' : 'reply did not match its schema',
            costMicroUsd: cost,
          };
      }
    },
  };
}
