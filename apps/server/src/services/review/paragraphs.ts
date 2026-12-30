/**
 * A judgment's paragraphs for the library editor's review (HLD 5.2 b, f): each with its opinion and role; her
 * correction of a role; approving a live lookup's text; retiring a second copy. Runs as the editor (nyaai_app);
 * migration 0006 lets her change only para_role, opinion and status on shared rows.
 */
import type pg from 'pg';

export interface ReviewParagraph {
  chunkId: string;
  seq: number;
  paraNo: string | null;
  kind: string;
  opinion: string | null;
  judge: string | null;
  role: string | null;
  text: string;
}

export async function judgmentParagraphs(db: pg.PoolClient, sourceId: string): Promise<ReviewParagraph[]> {
  const r = await db.query<{
    id: string;
    seq: number;
    para_no: string | null;
    kind: string;
    opinion: string | null;
    judge: string | null;
    para_role: string | null;
    text: string;
  }>(
    // The reader's opinion: while unconfirmed (migration 0034) the stored opinion is 'unknown', and she needs to see
    // what was read in order to judge it.
    "select id, seq, para_no, kind, coalesce(read_opinion, opinion) as opinion, judge, para_role, text from chunks where source_id = $1 and source_type = 'judgment' order by seq",
    [sourceId],
  );
  return r.rows.map((x) => ({
    chunkId: x.id,
    seq: x.seq,
    paraNo: x.para_no,
    kind: x.kind,
    opinion: x.opinion,
    judge: x.judge,
    role: x.para_role,
    text: x.text,
  }));
}

/**
 * The editor's correction of one paragraph's role (and opinion, when the split was wrong). Her opinion becomes the
 * reading; the paragraph carries it at once only in a judgment whose opinions are confirmed (migration 0034),
 * otherwise when she marks its labels checked.
 */
export async function setParagraphLabel(
  db: pg.PoolClient,
  chunkId: string,
  label: { role: string; opinion?: string },
): Promise<boolean> {
  const r = await db.query(
    `update chunks c set para_role = $2::para_role,
            read_opinion = coalesce($3::opinion_type, c.read_opinion),
            opinion = case when $3::opinion_type is null then c.opinion
                           when s.opinions_check = 'confirmed' then $3::opinion_type
                           else 'unknown'::opinion_type end
       from sources s
      where c.id = $1 and s.id = c.source_id and c.source_type = 'judgment' and c.kind <> 'headnote'`,
    [chunkId, label.role, label.opinion ?? null],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Her check of a judgment's labels confirms who wrote which opinion, as she saw them (migration 0034). */
export async function confirmOpinions(db: pg.PoolClient, sourceId: string): Promise<void> {
  await db.query(
    `update sources set opinions_check = 'confirmed',
            opinions_note = coalesce(opinions_note, '{}'::jsonb) || jsonb_build_object('confirmedBy', 'editor', 'confirmedAt', now())
      where id = $1 and type = 'judgment'`,
    [sourceId],
  );
  await db.query(
    'update chunks set opinion = read_opinion where source_id = $1 and read_opinion is not null and opinion is distinct from read_opinion',
    [sourceId],
  );
}

/** Approving a live lookup: the source and its chunks go from provisional to live (rows needing review stay). */
export async function approveSourceChunks(db: pg.PoolClient, sourceId: string): Promise<void> {
  await db.query("update chunks set status = 'live' where source_id = $1 and status = 'provisional'", [sourceId]);
}

/** A source taken out of the library (a second copy of a case it holds): its chunks leave search. */
export async function retireSourceChunks(db: pg.PoolClient, sourceId: string): Promise<void> {
  await db.query("update chunks set status = 'retired' where source_id = $1 and status <> 'retired'", [sourceId]);
}
