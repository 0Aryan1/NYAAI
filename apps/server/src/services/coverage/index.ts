/**
 * Coverage re-run (LLD §8.5 step 6): after an edit, a restore or "Remove unverified lines", the lecture's must-cover
 * items are matched again against the lines still in it. The list itself was made by the build (finaliseLecture);
 * this only moves items between covered and missing, and never touches what she left out on purpose.
 * Runs in her transaction (RLS).
 */
import type pg from 'pg';
import { coverageScore, matchCoverage, openGroups, type MustCoverItem } from '@nyaai/checker-rules';
import type { CoverageChangedItem, CoverageResponse } from '@nyaai/shared';
import { AppError } from '../../errors.ts';

type State = 'covered' | 'missing' | 'left_out_by_teacher';

interface ItemRow {
  id: string;
  section_key: string;
  item_kind: MustCoverItem['kind'] | 'left_out';
  item_ref: string | null;
  item_label: string | null;
  item_text: string | null;
  state: State;
  covered_by: string | null;
}

/** Only a statute part with its own words can be put on a slide for her; a leading case needs her teaching. */
export const canAddFor = (i: { item_kind: string; item_text: string | null; item_ref: string | null }) =>
  i.item_kind !== 'leading_case' && i.item_kind !== 'left_out' && !!i.item_text?.trim() && !!i.item_ref;

/**
 * Matches the items again and stores the new states, counts and score. Returns the items that were covered before
 * and are missing now (a removed line took their only covering citation).
 */
export async function rerunCoverage(c: pg.PoolClient, lectureId: string): Promise<CoverageChangedItem[]> {
  const status = (await c.query<{ status: string }>('select status from lectures where id = $1', [lectureId])).rows[0]
    ?.status;
  // While building, the build owns coverage (it runs once all parts are saved).
  if (status !== 'ready' && status !== 'taught') return [];
  const items = (
    await c.query<ItemRow>(
      "select id, section_key, item_kind, item_ref, item_label, item_text, state, covered_by from coverage_items where lecture_id = $1 and item_kind <> 'left_out'",
      [lectureId],
    )
  ).rows;
  if (!items.length) return [];
  const cited = (
    await c.query<{ id: string; source_id: string | null; chunk_id: string | null; span_text: string }>(
      "select id, source_id, chunk_id, span_text from citations where lecture_id = $1 and check_status <> 'removed' and span_text <> ''",
      [lectureId],
    )
  ).rows;
  const open = items.filter((i) => i.state !== 'left_out_by_teacher');
  const match = matchCoverage(
    open.map((i) => ({
      key: i.id,
      sectionKey: i.section_key,
      kind: i.item_kind as MustCoverItem['kind'],
      label: i.item_label ?? i.section_key,
      text: i.item_text,
      ref: i.item_ref ?? '',
    })),
    cited.map((x) => ({ citationId: x.id, sourceId: x.source_id, chunkId: x.chunk_id, span: x.span_text })),
  );

  const newlyMissing: CoverageChangedItem[] = [];
  const states = new Map<string, State>(items.map((i) => [i.id, i.state]));
  for (const i of open) {
    const by = match.get(i.id) ?? null;
    const next: State = by ? 'covered' : 'missing';
    if (next === i.state && by === i.covered_by) continue;
    if (i.state === 'covered' && next === 'missing')
      newlyMissing.push({
        id: i.id,
        label: i.item_label ?? i.section_key,
        sectionKey: i.section_key,
        canAdd: canAddFor(i),
      });
    states.set(i.id, next);
    await c.query('update coverage_items set state = $2, covered_by = $3 where id = $1', [i.id, next, by]);
  }
  await storeCoverageTotals(c, lectureId);
  return newlyMissing;
}

/** The lecture's coverage note count (open groups) and score, from its items as they stand. */
async function storeCoverageTotals(c: pg.PoolClient, lectureId: string): Promise<void> {
  const all = (
    await c.query<{ section_key: string; state: State }>(
      "select section_key, state from coverage_items where lecture_id = $1 and item_kind <> 'left_out'",
      [lectureId],
    )
  ).rows.map((a) => ({ sectionKey: a.section_key, state: a.state }));
  await c.query('update lectures set coverage_open = $2, coverage_score = $3 where id = $1', [
    lectureId,
    openGroups(all),
    coverageScore(all.map((a) => a.state)),
  ]);
}

/** Only the teacher clears a coverage note or a left-out item (HLD 5.2 d). */
export async function leaveOut(c: pg.PoolClient, itemId: string): Promise<void> {
  const item = (
    await c.query<{ lecture_id: string }>(
      "update coverage_items set state = 'left_out_by_teacher', ticked_by = app_user(), ticked_at = now() where id = $1 and state = 'missing' returning lecture_id",
      [itemId],
    )
  ).rows[0];
  if (!item) throw new AppError('NOT_FOUND', 'That item is not open.');
  await storeCoverageTotals(c, item.lecture_id);
}

/** "Article 19", "s. 34 Arbitration and Conciliation Act, 1996", from a section key ("<Act>:s34" / "<Act>:a19"). */
const sectionTitle = (key: string): string =>
  key.includes(':')
    ? key.replace(/^(.*):([sa])(.*)$/, (_m, act: string, k: string, n: string) =>
        k === 'a' ? `Article ${n}` : `s. ${n} ${act}`,
      )
    : key;

/** The Coverage tab: missing items grouped per section, the "left out" list, and questions the library could not answer. */
export async function coverageView(c: pg.PoolClient, lectureId: string): Promise<CoverageResponse | null> {
  const lecture = (
    await c.query<{
      plan: { notFound?: { partIndex: number; question: string }[] } | null;
      coverage_score: string | null;
    }>('select plan, coverage_score from lectures where id = $1', [lectureId])
  ).rows[0];
  if (!lecture) return null;
  const items = (
    await c.query<ItemRow & { reason: string | null }>(
      'select id, section_key, item_kind, item_ref, item_label, item_text, state, covered_by, reason from coverage_items where lecture_id = $1 order by section_key, item_label',
      [lectureId],
    )
  ).rows;
  const toItem = (i: (typeof items)[number]) => ({
    id: i.id,
    sectionKey: i.section_key,
    kind: i.item_kind,
    label: i.item_label ?? i.section_key,
    state: i.state,
    reason: i.reason,
    text: i.item_text,
    canAdd: i.state === 'missing' && canAddFor(i),
  });
  const groups = new Map<string, typeof items>();
  for (const i of items.filter((x) => x.item_kind !== 'left_out'))
    groups.set(i.section_key, [...(groups.get(i.section_key) ?? []), i]);
  const counted = items.filter((x) => x.item_kind !== 'left_out' && x.state !== 'left_out_by_teacher');
  return {
    score: lecture.coverage_score === null ? null : Number(lecture.coverage_score),
    covered: counted.filter((x) => x.state === 'covered').length,
    counted: counted.length,
    groups: [...groups].map(([key, list]) => ({
      sectionKey: key,
      title: sectionTitle(key),
      missing: list.filter((x) => x.state === 'missing').length,
      total: list.length,
      items: list.map(toItem),
    })),
    leftOut: items.filter((x) => x.item_kind === 'left_out').map((x) => ({ ...toItem(x), canAdd: false })),
    notFound: lecture.plan?.notFound ?? [],
  };
}
