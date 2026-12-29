/**
 * Citations and identifiers in one standard form (library plan step 7). For one source: every identifier its copies
 * carry (law-report citations, the Indian Kanoon document, the eSCR file, the Act number) goes into
 * source_identifiers, normalized; the work gets its stable address (work_key) and each unit one under it (unit_key).
 * Runs at the end of every load (finishSource, before the duplicate check, which compares identifiers) and as
 * `pnpm library identifiers` for what is already held. Run as the library role.
 *
 * Addresses are set once and never changed by code, because citations lock to them. A key another work already holds
 * is not taken: the identifier is still recorded, and the duplicate check puts the pair to the editor.
 */
import {
  actNumberIdentifier,
  parseCitations,
  unitKeys,
  urlIdentifiers,
  workKey,
  type Identifier,
  type UnitForKey,
} from '@nyaai/legal';
import type pg from 'pg';

type Db = pg.Pool | pg.PoolClient;

export interface IdentifierResult {
  identifiers: number;
  /** The address the work has after this run (new or already set), or null when it has no dependable number. */
  workKey: string | null;
  /** Another work already holds the address this one would get. */
  keyHeldBy: string | null;
  unitKeys: number;
}

export async function assignIdentifiers(db: Db, sourceId: string): Promise<IdentifierResult> {
  const s = (
    await db.query<{
      type: string;
      court_level: string | null;
      citation: string | null;
      url: string | null;
      details: Record<string, unknown> | null;
      work_key: string | null;
    }>('select type, court_level, citation, url, details, work_key from sources where id = $1', [sourceId])
  ).rows[0];
  if (!s) throw new Error(`source ${sourceId} not found`);
  const copies = (
    await db.query<{ citation: string | null; url: string | null }>(
      'select citation, url from source_copies where source_id = $1 order by in_use desc, created_at',
      [sourceId],
    )
  ).rows;

  const supremeCourt = s.court_level === 'supreme_court';
  const found = new Map<string, Identifier>();
  const add = (ids: (Identifier | null)[]) => {
    for (const i of ids)
      if (i && !found.has(`${i.scheme}:${i.normalized}`)) found.set(`${i.scheme}:${i.normalized}`, i);
  };
  for (const c of [{ citation: s.citation, url: s.url }, ...copies]) {
    add(parseCitations(c.citation, { supremeCourt }));
    add(urlIdentifiers(c.url));
  }
  if (s.type === 'act' || s.type === 'amending_act')
    add([actNumberIdentifier(s.details?.actNo as number | undefined, s.details?.actYear as number | undefined)]);
  const identifiers = [...found.values()];

  const key = workKey({ type: s.type, courtLevel: s.court_level, identifiers, details: s.details });
  for (const i of identifiers)
    await db.query(
      `insert into source_identifiers (college_id, source_id, scheme, value, normalized, is_primary)
       values (global_college(), $1, $2, $3, $4, $5)
       on conflict (source_id, scheme, normalized) do update set is_primary = source_identifiers.is_primary or excluded.is_primary`,
      [sourceId, i.scheme, i.value, i.normalized, !s.work_key && key?.from === i],
    );

  let current = s.work_key;
  let keyHeldBy: string | null = null;
  if (!current && key) {
    keyHeldBy =
      (await db.query<{ id: string }>('select id from sources where work_key = $1 and id <> $2', [key.key, sourceId]))
        .rows[0]?.id ?? null;
    if (!keyHeldBy) {
      await db.query('update sources set work_key = $2 where id = $1 and work_key is null', [sourceId, key.key]);
      current = key.key;
    }
  }

  let unitCount = 0;
  if (current) {
    const units = (
      await db.query<{
        id: string;
        seq: number;
        kind: string;
        parent_id: string | null;
        section: string | null;
        article: string | null;
        para_no: string | null;
        opinion: string | null;
        judge: string | null;
        header: string | null;
        unit_key: string | null;
      }>(
        `select id, seq, kind, parent_id, section, article, para_no, opinion, judge, header, unit_key
           from chunks where source_id = $1`,
        [sourceId],
      )
    ).rows;
    const computed = unitKeys(
      current,
      s.type,
      units.map((u): UnitForKey => ({
        id: u.id,
        seq: u.seq,
        kind: u.kind,
        parentId: u.parent_id,
        section: u.section,
        article: u.article,
        paraNo: u.para_no,
        opinion: u.opinion,
        judge: u.judge,
        header: u.header,
      })),
    );
    // Only units without an address get one; a new unit never takes an address an older one holds.
    const taken = new Set(units.flatMap((u) => (u.unit_key ? [u.unit_key] : [])));
    const ids: string[] = [];
    const keys: string[] = [];
    for (const u of units.filter((x) => !x.unit_key).sort((a, b) => a.seq - b.seq)) {
      let k = computed.get(u.id)!;
      for (let n = 2; taken.has(k); n++) k = `${computed.get(u.id)!}~${n}`;
      taken.add(k);
      ids.push(u.id);
      keys.push(k);
    }
    if (ids.length)
      unitCount =
        (
          await db.query(
            `update chunks c set unit_key = v.k from unnest($1::uuid[], $2::text[]) as v(id, k)
              where c.id = v.id and c.unit_key is null`,
            [ids, keys],
          )
        ).rowCount ?? 0;
  }
  return { identifiers: identifiers.length, workKey: current, keyHeldBy, unitKeys: unitCount };
}
