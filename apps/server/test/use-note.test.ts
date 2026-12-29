import { describe, expect, it } from 'vitest';
import { useNote } from '../src/services/build/checking.ts';

describe('what the writer is told about each source (library step 9)', () => {
  it('nothing for law or the Supreme Court; how to use a report, a paper, a High Court judgment or a quote-only text', () => {
    expect(useNote({ authority: 'law', mayAdapt: true, attribution: [] })).toBeNull();
    expect(useNote({ authority: 'binding_precedent', mayAdapt: true, attribution: [] })).toBeNull();
    expect(useNote({ authority: 'interpretive_aid', mayAdapt: true, attribution: ['Law Commission'] })).toBe(
      'USE: history only: claims of type history or quote that name Law Commission; never what the law is',
    );
    expect(useNote({ authority: 'opinion', mayAdapt: true, attribution: ['Baxi'] })).toContain(
      'name the author (Baxi)',
    );
    expect(useNote({ authority: 'precedent', mayAdapt: true, attribution: ['Bombay High Court'] })).toBe(
      'USE: name the court (Bombay High Court)',
    );
    expect(useNote({ authority: 'law', mayAdapt: false, attribution: [] })).toBe(
      'USE: quote only: claims of type quote, words exactly as printed',
    );
  });
});
