/**
 * Prices of the outside services, in one place (US$ per million tokens, list prices). Used to record what each call
 * cost (the `usage` table), which the monthly budget is checked against.
 *
 * A model missing from a table is priced at the most expensive model of its kind, so a budget is never under-counted,
 * and a warning names it once, so the table gets updated.
 */

/** Claude: input and output per million tokens. Cache write = 1.25× input, cache read = 0.1× input (gateway). */
const ANTHROPIC_PRICES: Record<string, { in: number; out: number }> = {
  'claude-haiku-5-5': { in: 0.1, out: 0.5 },
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-opus-5-5': { in: 4, out: 20 },
};
const ANTHROPIC_FALLBACK = 'claude-opus-5-5';

/** Voyage: embeddings and reranking, per million tokens. */
const VOYAGE_PRICES: Record<string, number> = {
  'voyage-law-2': 0.12,
  'rerank-2.5': 0.05,
  'rerank-2.5-lite': 0.02,
};

/**
 * Indian Kanoon: rupees per request (https://api.indiankanoon.org/pricing/, read 2027-01-01; prepaid, flat per call).
 * Recorded at list price even while the non-commercial free credit (Rs 10,000 a month) pays for them, as free Voyage
 * tokens are, so the usage log shows what a load would cost without it.
 */
const KANOON_PRICES_INR = {
  search: 0.5,
  originalDocument: 0.5,
  document: 0.2,
  fragment: 0.05,
  metainfo: 0.02,
} as const;
export type KanoonCall = keyof typeof KANOON_PRICES_INR;
/** Rupees per US dollar, only to put rupee bills into the US$ usage log; approximate by design. */
export const INR_PER_USD = 85;

const warned = new Set<string>();
function unknown(kind: string, model: string, fallback: string) {
  if (warned.has(`${kind}:${model}`)) return;
  warned.add(`${kind}:${model}`);
  process.emitWarning(
    `No ${kind} price for model "${model}"; costs are counted at the ${fallback} price. Add it to services/pricing.`,
    {
      code: 'NYAAI_UNKNOWN_MODEL_PRICE',
    },
  );
}

export function anthropicPrice(model: string): { in: number; out: number } {
  const p = ANTHROPIC_PRICES[model];
  if (p) return p;
  unknown('Claude', model, ANTHROPIC_FALLBACK);
  return ANTHROPIC_PRICES[ANTHROPIC_FALLBACK]!;
}

export function voyagePrice(model: string): number {
  const p = VOYAGE_PRICES[model];
  if (p !== undefined) return p;
  const highest = Math.max(...Object.values(VOYAGE_PRICES));
  unknown('Voyage', model, `highest Voyage (${highest})`);
  return highest;
}

/** What one Indian Kanoon request costs, in micro-USD for the usage log. */
export function kanoonCallMicroUsd(call: KanoonCall): number {
  return Math.round((KANOON_PRICES_INR[call] / INR_PER_USD) * 1_000_000);
}
