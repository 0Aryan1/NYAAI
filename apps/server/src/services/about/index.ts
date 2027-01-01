/**
 * Where the library's documents come from (GET /about/sources): each credit once, as the place's terms ask for it
 * (`sources.credit`, filled from `library_terms`), the logo the terms require beside it, and how many documents she
 * can see carry it. Runs in her transaction (RLS), so the counts are of what she can read.
 */
import type pg from 'pg';
import type { SourceCredits } from '@nyaai/shared';

export async function sourceCredits(c: pg.PoolClient): Promise<SourceCredits> {
  // Grouped first by place, so the logo is looked up once per place, not once per document.
  const r = await c.query<{ credit: string; credit_logo: string | null; works: number }>(
    `select g.credit, library_credit_logo(g.origin, g.via, g.permission) as credit_logo, sum(g.n)::int as works
       from (select s.credit, s.origin, s.via, case when s.permission_ref is not null then 'own' end as permission,
                    count(*) as n
               from sources s
              where s.visibility = 'shared' and s.status <> 'retired' and s.credit is not null
              group by 1, 2, 3, 4) g
      group by 1, 2
      order by 3 desc, 1`,
  );
  return { sources: r.rows.map((x) => ({ credit: x.credit, creditLogo: x.credit_logo, works: x.works })) };
}
