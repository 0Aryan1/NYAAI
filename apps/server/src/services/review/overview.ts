/**
 * The library team's home (LIB-1 "one queue"): what is waiting on each desk, counted in SQL by the same rules each
 * desk's list uses (`JUDGMENT_TODO`, `LAW_TEXT_TODO`, `TOPICS_RATED`): no list is loaded to be counted. A gap is
 * waiting while open, looking or loaded; a report is overdue past its due time. Runs as the editor (RLS).
 */
import type pg from 'pg';
import type { LibraryOverview } from '@nyaai/shared';
import { TOPICS_RATED } from '../topics/coverage.ts';
import { JUDGMENT_TODO } from './index.ts';
import { LAW_TEXT_TODO } from './law-texts.ts';

export async function libraryOverview(c: pg.PoolClient): Promise<LibraryOverview> {
  const counts = (
    await c.query<{
      judgments: number;
      judgments_to_check: number;
      law_texts: number;
      law_to_check: number;
      law_missing: number;
      topics_empty: number;
      topics_partial: number;
      topics_covered: number;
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
             and ${JUDGMENT_TODO}) as judgments_to_check,
         (select count(*)::int from sources s where s.type in ('act', 'constitution') and s.visibility = 'shared'
             and s.status <> 'retired' and s.content_hash not like 'pending:%') as law_texts,
         (select count(*)::int from sources s where s.type in ('act', 'constitution') and s.visibility = 'shared'
             and s.status <> 'retired' and s.content_hash not like 'pending:%' and ${LAW_TEXT_TODO}) as law_to_check,
         (select count(*)::int from sources s where s.type = 'act' and s.visibility = 'shared'
             and s.status <> 'retired' and cardinality(s.missing_sections) > 0) as law_missing,
         (select count(*) filter (where rank = 0)::int from (${TOPICS_RATED}) r) as topics_empty,
         (select count(*) filter (where rank = 1)::int from (${TOPICS_RATED}) r) as topics_partial,
         (select count(*) filter (where rank = 2)::int from (${TOPICS_RATED}) r) as topics_covered,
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
  return {
    judgments: { toCheck: counts.judgments_to_check, total: counts.judgments },
    lawTexts: { toCheck: counts.law_to_check, withMissingSections: counts.law_missing, total: counts.law_texts },
    stillLoading: counts.still_loading,
    topics: { empty: counts.topics_empty, partial: counts.topics_partial, covered: counts.topics_covered },
    gaps: { waiting: counts.gaps_waiting },
    reports: { open: counts.reports_open, overdue: counts.reports_overdue },
    mappings: { unsigned: counts.mappings_unsigned },
  };
}
