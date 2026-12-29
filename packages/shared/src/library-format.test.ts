import { describe, expect, it } from 'vitest';
import { SourceType, sourceDetails } from './library-format.ts';

describe('sources.details per type', () => {
  it('has a schema for every type', () => {
    for (const t of SourceType.options) expect(sourceDetails(t), t).toBeDefined();
  });

  it('accepts what eSCR gives for a judgment and rejects unknown or malformed fields', () => {
    const judgment = sourceDetails('judgment');
    expect(
      judgment.safeParse({
        bench: ['Dr D.Y. Chandrachud, CJI', 'J.B. Pardiwala, J.'],
        author: 'J.B. Pardiwala, J.',
        caseNumbers: ['Civil Appeal No. 1234 of 2024'],
        lowerCourt: { court: 'High Court of Patna', decidedOn: '2023-02-01' },
      }).success,
    ).toBe(true);
    expect(judgment.safeParse({ judges: ['x'] }).success).toBe(false); // not a field of the format
    expect(judgment.safeParse({ lowerCourt: { court: 'x', decidedOn: '01-02-2023' } }).success).toBe(false);
  });

  it('needs the report number of a Law Commission report and the authors of a paper', () => {
    expect(sourceDetails('law_commission_report').safeParse({ reportNo: 223 }).success).toBe(true);
    expect(sourceDetails('law_commission_report').safeParse({}).success).toBe(false);
    expect(sourceDetails('paper').safeParse({ authors: [] }).success).toBe(false);
    expect(sourceDetails('constitution').safeParse({ asOn: '2026-09-10' }).success).toBe(true);
  });
});
