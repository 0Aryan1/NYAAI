/**
 * Library editor review of judgments (HLD 5.2 a, b, f; LIB-1, LIB-2). Each action closes the matching item in the
 * editor's review queue. Lectures already built keep their flags until rebuilt, except case status, which the Studio
 * reads live.
 *  - roles checked: sets sources.roles_sampled (C7 then lets high-risk "held" claims rest on the judgment);
 *  - approve: a live lookup (e.g. Indian Kanoon) goes from provisional to live;
 *  - same case?: a lookup loaded a judgment that may be one already held (0012). A different case clears the
 *    question; the same case retires the new copy and keeps its link on the case that stays;
 *  - case status: the expert's finding that a case is still good law, doubted, overruled or reversed.
 * Runs as the editor (RLS).
 */
import type pg from 'pg';
import { signalText, type DuplicateSignal } from '@nyaai/legal';
import type { CaseStatus, JudgmentTab, ReviewJudgment, ReviewJudgmentList, SetCaseStatus } from '@nyaai/shared';
import { AppError } from '../../errors.ts';
import { approveSourceChunks, confirmOpinions, judgmentParagraphs, retireSourceChunks } from './paragraphs.ts';
import { keyColumns, keysetOf, keysetSql, type KeysetPage, type SortKey } from '../../lib/page.ts';

type Status = ReviewJudgment['status'];
type QueueKind = 'role_sample' | 'provisional_source' | 'case_status' | 'library_gap';

/** A `date` column as YYYY-MM-DD, read in local time (pg gives local midnight). */
const isoDate = (d: Date | null) =>
  d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null;

/**
 * Closes the open review item(s) for `refId` (of one kind, or any kind when null), recording what she did. The
 * editor is recorded as the one who did it, unless `byEditor` is false (a gap closed by the lookup itself).
 */
export async function resolveQueueItem(
  c: pg.PoolClient,
  refId: string,
  kind: QueueKind | null,
  resolution: Record<string, unknown>,
  byEditor = true,
): Promise<void> {
  await c.query(
    `update review_queue
        set state = 'resolved', resolved_at = now(), resolution = $3::jsonb,
            assignee_id = case when $4 then app_user() else assignee_id end
      where ref_id = $1 and ($2::text is null or kind::text = $2) and state in ('open', 'in_progress')`,
    [refId, kind, JSON.stringify(resolution), byEditor],
  );
}

/** Opens a resolved review item again (a gap she reopened). */
export async function reopenQueueItem(c: pg.PoolClient, refId: string, kind: QueueKind): Promise<void> {
  await c.query(
    "update review_queue set state = 'open', resolved_at = null where ref_id = $1 and kind::text = $2 and state = 'resolved'",
    [refId, kind],
  );
}

/**
 * Why a removed source was removed: the editor's reason, or that it was a second copy of a case already held. Null for
 * a source that is not removed. A SQL expression on `s` (the source row).
 */
export const REMOVED_NOTE = `case when s.status = 'retired' then (
    select coalesce(q.resolution->>'reason', case when q.resolution->>'action' = 'same_case'
                                                   then 'A second copy of a case already in the library' end)
      from review_queue q where q.ref_id = s.id and q.resolution->>'action' in ('removed', 'same_case')
     order by q.resolved_at desc limit 1) end`;

/**
 * A judgment still to check: its labels, its case status, its approval, or whether it is a second copy. One rule,
 * used by the judgments list and the library home. A SQL expression on `s` (the source) and `cs` (case_status_v).
 */
export const JUDGMENT_TODO = `(not s.roles_sampled or coalesce(cs.status, 'not_verified') = 'not_verified'
  or s.status = 'provisional' or s.maybe_same_as is not null)`;

const JUDGMENT_TABS: Record<JudgmentTab, string> = {
  todo: `s.status <> 'retired' and ${JUDGMENT_TODO}`,
  done: `s.status <> 'retired' and not ${JUDGMENT_TODO}`,
  all: `s.status <> 'retired'`,
  removed: `s.status = 'retired'`,
};
const JUDGMENT_ORDER: SortKey[] = [
  { expr: 's.title', dir: 'asc' },
  { expr: 's.id', dir: 'asc' },
];

/**
 * Shared judgments, one page at a time, in a fixed order (by title): one never jumps down the list once she has
 * worked on it. A tab (still to check, done, all in the library, removed) and words in the title; each tab's size for
 * the same words comes with every page.
 */
export async function listJudgments(
  c: pg.PoolClient,
  query: { tab: JudgmentTab; q?: string | undefined },
  page: KeysetPage,
): Promise<ReviewJudgmentList> {
  const base = `from sources s left join case_status_v cs on cs.source_id = s.id
        where s.type = 'judgment' and s.visibility = 'shared' and ($1::text is null or s.title ilike '%' || $1 || '%')`;
  const words = query.q || null;
  const k = keysetSql(JUDGMENT_ORDER, page, 2);
  const rows = (
    await c.query<{
      id: string;
      title: string;
      court: string | null;
      decided_on: Date | null;
      status: Status;
      roles_sampled: boolean;
      paragraphs: number;
      origin: string;
      scanned: boolean;
      case_status: CaseStatus;
      maybe_same: boolean;
      removed_note: string | null;
    }>(
      `select s.id, s.title, s.court, s.decided_on, s.status, s.roles_sampled, s.origin, s.scanned, cs.status as case_status,
              s.maybe_same_as is not null as maybe_same,
              (select count(*)::int from chunks k where k.source_id = s.id and k.kind <> 'headnote') as paragraphs,
              ${REMOVED_NOTE} as removed_note${keyColumns(JUDGMENT_ORDER)}
         ${base} and ${JUDGMENT_TABS[query.tab]} and ${k.where}${k.tail}`,
      [words, ...k.params],
    )
  ).rows;
  const counts = (
    await c.query<ReviewJudgmentList['counts']>(
      `select count(*) filter (where ${JUDGMENT_TABS.todo})::int as todo,
              count(*) filter (where ${JUDGMENT_TABS.done})::int as done,
              count(*) filter (where ${JUDGMENT_TABS.all})::int as "all",
              count(*) filter (where ${JUDGMENT_TABS.removed})::int as removed
         ${base}`,
      [words],
    )
  ).rows[0]!;
  const { rows: shown, nextCursor } = keysetOf(rows, page, JUDGMENT_ORDER);
  return {
    nextCursor,
    counts,
    judgments: shown.map((x) => ({
      id: x.id,
      title: x.title,
      court: x.court,
      decidedOn: isoDate(x.decided_on),
      status: x.status,
      rolesChecked: x.roles_sampled,
      paragraphs: x.paragraphs,
      origin: x.origin,
      scanned: x.scanned,
      caseStatus: x.case_status ?? 'not_verified',
      maybeSame: x.maybe_same,
      note: x.removed_note,
    })),
  };
}

/** One judgment for review: its copies, the expert's status findings, a same-case question, and every paragraph. */
export async function getJudgment(c: pg.PoolClient, id: string): Promise<ReviewJudgment | null> {
  const s = (
    await c.query<{
      id: string;
      title: string;
      court: string | null;
      decided_on: Date | null;
      url: string | null;
      status: Status;
      roles_sampled: boolean;
      origin: string;
      citation: string | null;
      scanned: boolean;
      expires_at: Date | null;
      same_id: string | null;
      same_title: string | null;
      same_court: string | null;
      same_decided_on: Date | null;
      same_signals: DuplicateSignal[] | null;
      same_overlap: string | null;
      removed_note: string | null;
      opinions_check: 'pending' | 'confirmed' | 'flagged' | null;
      opinions_problems: string[] | null;
    }>(
      `select s.id, s.title, s.court, s.decided_on, s.url, s.status, s.roles_sampled, s.origin, s.citation, s.scanned, s.expires_at,
              s.opinions_check, array(select jsonb_array_elements_text(coalesce(s.opinions_note->'problems', '[]'))) as opinions_problems,
              ${REMOVED_NOTE} as removed_note,
              m.id as same_id, m.title as same_title, m.court as same_court, m.decided_on as same_decided_on,
              p.signals as same_signals, p.overlap as same_overlap
         from sources s left join sources m on m.id = s.maybe_same_as and m.status <> 'retired'
         left join duplicate_pairs p on least(p.keep_id, p.other_id) = least(s.id, m.id)
                                    and greatest(p.keep_id, p.other_id) = greatest(s.id, m.id)
        where s.id = $1 and s.type = 'judgment'`,
      [id],
    )
  ).rows[0];
  if (!s) return null;
  const copies = (
    await c.query<{
      origin: string;
      url: string | null;
      citation: string | null;
      scanned: boolean;
      agreement: string | null;
      in_use: boolean;
    }>(
      'select origin, url, citation, scanned, agreement, in_use from source_copies where source_id = $1 order by in_use desc, created_at',
      [id],
    )
  ).rows;
  const history = (
    await c.query<{
      treatment: CaseStatus;
      note: string | null;
      by_case: string | null;
      confirmed_by: string | null;
      confirmed_at: Date;
    }>(
      `select t.treatment::text as treatment, t.note, coalesce(t.citing_case_name, cs.title) as by_case, u.name as confirmed_by, t.confirmed_at
         from case_treatments t left join sources cs on cs.id = t.citing_source_id left join users u on u.id = t.confirmed_by
        where t.cited_source_id = $1 and t.confirmed_at is not null and t.rejected_at is null
        order by t.confirmed_at desc`,
      [id],
    )
  ).rows;
  const checks = (
    await c.query<{
      field: 'neutral_citation' | 'scr_citation' | 'decided_on';
      catalogue: string;
      document: string;
      used: 'catalogue' | 'document';
    }>(
      "select field, catalogue, document, used from metadata_checks where source_id = $1 and verdict = 'open' order by field",
      [id],
    )
  ).rows;
  const paragraphs = await judgmentParagraphs(c, id);
  return {
    id: s.id,
    title: s.title,
    court: s.court,
    decidedOn: isoDate(s.decided_on),
    url: s.url,
    status: s.status,
    rolesChecked: s.roles_sampled,
    origin: s.origin,
    citation: s.citation,
    scanned: s.scanned,
    expiresAt: s.expires_at?.toISOString() ?? null,
    note: s.removed_note,
    copies: copies.map((x) => ({
      origin: x.origin,
      url: x.url,
      citation: x.citation,
      scanned: x.scanned,
      agreement: x.agreement === null ? null : Number(x.agreement),
      inUse: x.in_use,
    })),
    caseStatus: history[0]?.treatment ?? 'not_verified',
    statusHistory: history.map((h) => ({
      status: h.treatment,
      note: h.note,
      byCase: h.by_case,
      confirmedBy: h.confirmed_by,
      confirmedAt: h.confirmed_at.toISOString(),
    })),
    maybeSameAs: s.same_id
      ? {
          id: s.same_id,
          title: s.same_title!,
          court: s.same_court,
          decidedOn: isoDate(s.same_decided_on),
          reasons: (s.same_signals ?? ['same_parties'])
            .filter((x) => x !== 'editor')
            .map((x) => signalText(x, s.same_overlap === null ? null : Number(s.same_overlap))),
        }
      : null,
    catalogueChecks: checks,
    opinionsCheck: { status: s.opinions_check, problems: s.opinions_problems ?? [] },
    paragraphs: paragraphs.map((p) => ({
      chunkId: p.chunkId,
      paraNo: p.paraNo,
      kind: p.kind,
      opinion: p.opinion,
      judge: p.judge,
      role: p.role,
      text: p.text,
    })),
  };
}

/** She has read the paragraphs and their labels are right (after any corrections). */
export async function markRolesChecked(c: pg.PoolClient, id: string): Promise<void> {
  const s = await c.query("update sources set roles_sampled = true where id = $1 and type = 'judgment' returning id", [
    id,
  ]);
  if (!s.rowCount) throw new AppError('NOT_FOUND', 'We could not find that judgment.');
  // She saw each paragraph's opinion and judge with its label: her check is the human key for who wrote what
  // (migration 0034), and the machine never overrides it.
  await confirmOpinions(c, id);
  await resolveQueueItem(c, id, 'role_sample', { action: 'roles_checked' });
}

/** A live lookup is the right judgment and its text is sound: provisional → live. */
export async function approveJudgment(c: pg.PoolClient, id: string): Promise<void> {
  const open = await c.query(
    "select 1 from sources s join sources m on m.id = s.maybe_same_as and m.status <> 'retired' where s.id = $1",
    [id],
  );
  if (open.rowCount)
    throw new AppError(
      'VALIDATION_FAILED',
      'First say whether this is the same case as the one already in the library.',
    );
  await approveSource(c, id, ['judgment'], 'That judgment is not waiting for approval.');
  // Approving it confirms the citation and date shown, where the catalogue and the document disagreed (step 13).
  await c.query(
    "update metadata_checks set verdict = 'confirmed', decided_by = app_user(), decided_at = now() where source_id = $1 and verdict = 'open'",
    [id],
  );
}

/**
 * A source the editor has checked goes from provisional ("not yet reviewed") to live, with its paragraphs or
 * sections, and its review item is closed. Only sources of the given types: each desk approves its own.
 */
export async function approveSource(c: pg.PoolClient, id: string, types: string[], notWaiting: string): Promise<void> {
  const s = await c.query(
    "update sources set status = 'live' where id = $1 and status = 'provisional' and type::text = any($2) returning id",
    [id, types],
  );
  if (!s.rowCount) throw new AppError('NOT_FOUND', notWaiting);
  await approveSourceChunks(c, id);
  await resolveQueueItem(c, id, 'provisional_source', { action: 'approved' });
}

/**
 * A wrong source leaves the library: wrong Act or edition, a damaged copy, not a judgment at all. Its text leaves
 * search and the topic views at once (they read only sources that are not retired); lectures already built keep the
 * exact words they cite. Every open review item for it is closed, with her reason (shown on the Removed list).
 */
export async function retireSource(c: pg.PoolClient, id: string, reason: string): Promise<void> {
  const s = await c.query(
    `update sources set status = 'retired', maybe_same_as = null
      where id = $1 and visibility = 'shared' and status <> 'retired' returning id`,
    [id],
  );
  if (!s.rowCount) throw new AppError('NOT_FOUND', 'That source is not in the library.');
  await retireSourceChunks(c, id);
  // The reason is kept on a review item of its own (open ones are closed with it too), so it can be shown later.
  await resolveQueueItem(c, id, null, { action: 'removed', reason });
  await c.query(
    `insert into review_queue (college_id, kind, ref_id, priority, state, resolved_at, resolution, assignee_id)
     values (global_college(), 'provisional_source', $1, 3, 'resolved', now(), $2::jsonb, app_user())`,
    [id, JSON.stringify({ action: 'removed', reason })],
  );
}

/**
 * Puts a removed source back, as "not yet reviewed": the editor approves it again, so nothing returns to lectures
 * unchecked. A chunk missing the labels a source of its kind needs goes back to "needs review", as at loading.
 */
export async function restoreSource(c: pg.PoolClient, id: string): Promise<void> {
  const s = await c.query(
    `update sources set status = 'provisional'
      where id = $1 and visibility = 'shared' and status = 'retired' and content_hash not like 'pending:%' returning id`,
    [id],
  );
  if (!s.rowCount) throw new AppError('NOT_FOUND', 'That source was not removed.');
  await c.query(
    `update chunks set status = case
        when (source_type = 'act' and (act_name is null or section is null))
          or (source_type = 'constitution' and article is null)
          or (source_type = 'judgment' and kind <> 'headnote' and (court is null or decided_on is null or para_no is null))
        then 'needs_review'::lib_status else 'provisional'::lib_status end
      where source_id = $1 and status = 'retired'`,
    [id],
  );
  await c.query(
    `insert into review_queue (college_id, kind, ref_id, priority)
     select global_college(), 'provisional_source', $1, 2
      where not exists (select 1 from review_queue where ref_id = $1 and kind = 'provisional_source' and state in ('open', 'in_progress'))`,
    [id],
  );
}

/**
 * "Is this the same case as …?" A different case: the question is closed. The same case: this copy leaves the
 * library (its paragraphs leave search) and its link is kept on the case that stays, so no lookup loads it again.
 */
export async function answerSameCase(c: pg.PoolClient, id: string, same: boolean): Promise<void> {
  const s = (
    await c.query<{ keep: string }>(
      "select maybe_same_as as keep from sources where id = $1 and type = 'judgment' and maybe_same_as is not null",
      [id],
    )
  ).rows[0];
  if (!s) throw new AppError('NOT_FOUND', 'That judgment has no open same-case question.');
  // Her answer is kept on the pair (0026), so the duplicate check never asks it again.
  await c.query(
    `insert into duplicate_pairs (keep_id, other_id, signals, verdict, decided_by, decided_at)
     values ($1, $2, '{editor}', $3, app_user(), now())
     on conflict (least(keep_id, other_id), greatest(keep_id, other_id)) do update
       set verdict = excluded.verdict, decided_by = excluded.decided_by, decided_at = excluded.decided_at`,
    [s.keep, id, same ? 'same' : 'different'],
  );
  if (!same) {
    // The next open question about this judgment, if the check found another possible copy.
    await c.query(
      `update sources set maybe_same_as = (
         select p.keep_id from duplicate_pairs p join sources k on k.id = p.keep_id
          where p.other_id = $1 and p.verdict = 'open' and k.status <> 'retired' order by p.found_at limit 1)
        where id = $1`,
      [id],
    );
    return;
  }
  await c.query(
    `insert into source_copies (college_id, source_id, origin, url, storage_key, content_hash, citation, scanned, agreement, in_use)
     select global_college(), $2, origin, url, storage_key, content_hash, citation, scanned, null, false
       from sources where id = $1 and storage_key is not null
     on conflict (source_id, content_hash) do nothing`,
    [id, s.keep],
  );
  await c.query("update sources set status = 'retired', maybe_same_as = null where id = $1", [id]);
  await retireSourceChunks(c, id);
  await resolveQueueItem(c, id, null, { action: 'same_case', kept: s.keep });
}

/**
 * The expert's finding on a case's current status (HLD 5.2 a: who, when and on what basis). The newest confirmed
 * finding is what every lecture shows, at once: lectures read case status live.
 */
export async function setCaseStatus(c: pg.PoolClient, id: string, body: SetCaseStatus): Promise<void> {
  const s = await c.query("select 1 from sources where id = $1 and type = 'judgment'", [id]);
  if (!s.rowCount) throw new AppError('NOT_FOUND', 'We could not find that judgment.');
  await c.query(
    `insert into case_treatments (cited_source_id, citing_case_name, treatment, suggested_by, confirmed_by, confirmed_at, note)
     values ($1, $2, $3, 'editor', app_user(), now(), $4)`,
    [id, body.status === 'good_law' ? null : body.byCase, body.status, body.note],
  );
  await resolveQueueItem(c, id, 'case_status', { action: 'case_status', status: body.status });
}
