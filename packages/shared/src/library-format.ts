import { z } from 'zod';

/**
 * The library's standard format (docs/library-format.md; migrations 0024–0025): the values each work, copy and unit
 * may carry, and the per-type `sources.details` every adapter must write. Adapters validate with `sourceDetails`
 * before writing; anything that fails stays out of `details` and the source goes to `needs_review` (LLD §6.5).
 */

export const SourceType = z.enum([
  'act',
  'rule',
  'constitution',
  'judgment',
  'notification',
  'teacher_note',
  'teacher_slides',
  'reading',
  'news',
  'web',
  'regulation',
  'circular',
  'amending_act',
  'debate',
  'law_commission_report',
  'committee_report',
  'paper',
]);
export type SourceType = z.infer<typeof SourceType>;

export const SourceOrigin = z.enum([
  'india_code',
  'egazette',
  'court_site',
  'indian_kanoon',
  'perplexity',
  'upload',
  'admin',
  'escr',
  'ecourts',
  'nclt',
  'nclat',
  'ibbi',
  'mca',
  'sebi',
  'legislative_dept',
  'lok_sabha',
  'law_commission',
  'publisher',
]);
export type SourceOrigin = z.infer<typeof SourceOrigin>;

/** What a work may prove (enforced by the checks from step 9). */
export const SourceAuthority = z.enum([
  'law',
  'binding_precedent',
  'precedent',
  'foreign_precedent',
  'guidance',
  'interpretive_aid',
  'opinion',
  'own_material',
  'not_evidence',
]);
export type SourceAuthority = z.infer<typeof SourceAuthority>;

/** What the licence of the copy in use allows. Teachers see all but `blocked`; `testing_only` is labelled. */
export const UseScope = z.enum(['any', 'non_commercial', 'testing_only', 'blocked']);
export type UseScope = z.infer<typeof UseScope>;

export const TextOrigin = z.enum(['born_digital', 'official_text_layer', 'our_ocr', 'html', 'typed']);
export type TextOrigin = z.infer<typeof TextOrigin>;

export const DateKind = z.enum(['decided', 'assented', 'in_force', 'published', 'sitting', 'notified', 'as_on']);
export const DecisionKind = z.enum(['judgment', 'order', 'reference_answered', 'procedural']);
export const JudgmentPart = z.enum(['judgment', 'editorial', 'record']);
export const UnitKind = z.enum([
  'section',
  'subsection',
  'article',
  'clause',
  'paragraph',
  'paragraph_block',
  'heading_block',
  'slide',
  'headnote',
  'record',
  'speech',
  'report_paragraph',
  'paper_paragraph',
  'schedule',
  'form',
]);
export const IdentifierScheme = z.enum([
  'neutral',
  'scr',
  'scc',
  'air',
  'other_report',
  'cnr',
  'case_no',
  'act_no',
  'lci_report',
  'doi',
  'kanoon_tid',
  'escr_path',
  'gazette',
]);
export const LinkKind = z.enum([
  'cites',
  'applies',
  'amends',
  'inserts',
  'substitutes',
  'omits',
  'repeals',
  'appeal_from',
  'connected_with',
  'draft_of',
]);

const isoDate = z.iso.date();
const text = z.string().trim().min(1);

export const JudgmentDetails = z.strictObject({
  bench: z.array(text).optional(),
  author: text.optional(),
  disposal: text.optional(),
  caseNumbers: z.array(text).optional(),
  lowerCourt: z.strictObject({ court: text, caseNo: text.optional(), decidedOn: isoDate.optional() }).optional(),
  actsListed: z.array(text).optional(),
  keywords: z.array(text).optional(),
  issue: text.optional(),
});
export const ActDetails = z.strictObject({
  actNo: z.number().int().positive().optional(),
  actYear: z.number().int().min(1800).max(2100).optional(),
  assentedOn: isoDate.optional(),
  shortTitle: text.optional(),
  ministry: text.optional(),
});
export const ConstitutionDetails = z.strictObject({ asOn: isoDate });
export const InstrumentDetails = z.strictObject({
  issuedBy: text.optional(),
  number: text.optional(),
  underAct: text.optional(),
  underSection: text.optional(),
  gazetteRef: text.optional(),
});
export const DebateDetails = z.strictObject({
  volume: z.number().int().positive(),
  sittingOn: isoDate,
  sittingNo: z.number().int().positive().optional(),
});
export const LawCommissionDetails = z.strictObject({
  reportNo: z.number().int().positive(),
  commission: text.optional(),
  submittedOn: isoDate.optional(),
  subject: text.optional(),
});
export const CommitteeDetails = z.strictObject({
  committee: text,
  chair: text.optional(),
  submittedOn: isoDate.optional(),
});
export const PaperDetails = z.strictObject({
  authors: z.array(text).min(1),
  journal: text.optional(),
  volume: text.optional(),
  issue: text.optional(),
  pages: text.optional(),
  doi: text.optional(),
  oaStatus: z.enum(['gold', 'green', 'hybrid', 'bronze', 'diamond', 'closed']).optional(),
});
const NoDetails = z.strictObject({});

const detailsByType: Record<SourceType, z.ZodType> = {
  judgment: JudgmentDetails,
  act: ActDetails,
  amending_act: ActDetails,
  constitution: ConstitutionDetails,
  rule: InstrumentDetails,
  regulation: InstrumentDetails,
  circular: InstrumentDetails,
  notification: InstrumentDetails,
  debate: DebateDetails,
  law_commission_report: LawCommissionDetails,
  committee_report: CommitteeDetails,
  paper: PaperDetails,
  teacher_note: NoDetails,
  teacher_slides: NoDetails,
  reading: NoDetails,
  news: NoDetails,
  web: NoDetails,
};

/** The schema `sources.details` must match for a work of this type. */
export function sourceDetails(type: SourceType): z.ZodType {
  return detailsByType[type];
}
