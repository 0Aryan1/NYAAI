/**
 * The library team's home (LIB-1 "one queue"): what is waiting on each desk, counted by the same rules each desk
 * uses: a judgment still needs its labels, its status, its approval or a same-case answer; a law text its approval or
 * a sample, or has missing sections (services/review/law-texts.ts); a topic is rated by `topicRating`; a gap is
 * waiting while open, looking or loaded; a report is overdue past its due time. Runs as the editor (RLS).
 */
import type pg from 'pg';
import { topicRating, type LibraryOverview } from '@nyaai/shared';
import { topicCoverage } from '../topics/coverage.ts';
import { listLawTexts } from './law-texts.ts';

export async function libraryOverview(c: pg.PoolClient): Promise<LibraryOverview> {
  const counts = (
    await c.query<{
      judgments: number;
      judgments_to_check: number;
      still_loading: number;
      gaps_waiting: number;
      reports_open: number;
      reports_overdue: number;
      mappings_unsigned: number;
    }>(
      `select
         (select count(*)::int from sources s where s.type = 'judgment' and s.visibility = 'shared' and s.status <> 'retired') as judgments,
         (select count(*)::int from sources s left join case_status_v cs on cs.source_id = s.id
           where s.type = 'judgment' and s.visibility = 'shared' and s.status <> 'retired'
             and (not s.roles_sampled or coalesce(cs.status, 'not_verified') = 'not_verified'
                  or s.status = 'provisional' or s.maybe_same_as is not null)) as judgments_to_check,
         (select count(*)::int from sources s
           where s.visibility = 'shared' and s.status = 'processing' and s.content_hash not like 'pending:%') as still_loading,
         (select count(*)::int from library_gaps where state in ('open', 'looking', 'loaded')) as gaps_waiting,
         (select count(*)::int from reports where status in ('open', 'in_progress')) as reports_open,
         (select count(*)::int from reports r where r.status in ('open', 'in_progress')
             and exists (select 1 from review_queue q where q.ref_id = r.id and q.kind = 'wrong_fact'
                           and q.state in ('open', 'in_progress') and q.due_at < now())) as reports_overdue,
         (select count(*)::int from law_mappings where reviewed_at is null) as mappings_unsigned`,
    )
  ).rows[0]!;
  const law = (await listLawTexts(c)).lawTexts.filter((t) => t.status !== 'retired');
  const topics = { empty: 0, partial: 0, covered: 0 };
  for (const t of (await topicCoverage(c)).topics) topics[topicRating(t)]++;
  return {
    judgments: { toCheck: counts.judgments_to_check, total: counts.judgments },
    lawTexts: {
      toCheck: law.filter((t) => !t.checked || t.missingSections.length > 0).length,
      withMissingSections: law.filter((t) => t.missingSections.length > 0).length,
      total: law.length,
    },
    stillLoading: counts.still_loading,
    topics,
    gaps: { waiting: counts.gaps_waiting },
    reports: { open: counts.reports_open, overdue: counts.reports_overdue },
    mappings: { unsigned: counts.mappings_unsigned },
  };
}
