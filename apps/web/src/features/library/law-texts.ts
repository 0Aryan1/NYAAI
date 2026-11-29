/**
 * The library editor's check of law texts (Acts and the Constitution), without the screen: what is still to do on
 * each, how the list is filtered and counted, and how missing sections and origins are put in words.
 */
import type { LawTextItem } from '@nyaai/shared';

export type LawFilter = 'todo' | 'done' | 'removed';

/** "7–14, 23, 25–26": runs of section numbers joined, so a long gap reads at a glance. */
export function sectionRuns(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const runs: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]!;
    let end = start;
    while (sorted[i + 1] === end + 1) end = sorted[++i]!;
    runs.push(end === start ? String(start) : end === start + 1 ? `${start}, ${end}` : `${start}–${end}`);
  }
  return runs.join(', ');
}

/** "Sections 7–14 are missing" / "Section 9 is missing". */
export function missingText(numbers: number[]): string {
  if (!numbers.length) return '';
  return numbers.length === 1
    ? `Section ${numbers[0]} is missing`
    : `${numbers.length} sections are missing: ${sectionRuns(numbers)}`;
}

/** Where the text came from, in the editor's words. */
export function lawOriginLabel(x: Pick<LawTextItem, 'origin' | 'loadedByLookup'>): string {
  const base =
    x.origin === 'india_code'
      ? 'India Code'
      : x.origin === 'egazette'
        ? 'e-Gazette'
        : x.origin === 'admin'
          ? 'Added by the library team'
          : 'Other source';
  return x.loadedByLookup ? `${base}, found by a gap lookup` : base;
}

/** What is still to do on a law text, in a few words each; empty when it is done. */
export function lawStillToDo(x: LawTextItem): string[] {
  if (x.status === 'retired') return [];
  return [
    x.status === 'processing' && 'still loading',
    x.status === 'needs_review' && 'sections need labels',
    x.status === 'provisional' && 'approval',
    x.status === 'live' && !x.checked && 'sample it',
    x.missingSections.length > 0 && `${x.missingSections.length} missing`,
  ].filter((t): t is string => !!t);
}

export const lawTodo = (x: LawTextItem) => lawStillToDo(x).length > 0;

const inFilter = (x: LawTextItem, f: LawFilter) =>
  f === 'removed' ? x.status === 'retired' : x.status !== 'retired' && (f === 'todo' ? lawTodo(x) : !lawTodo(x));

/** The list as she filtered it, and by words in the title or the Act's name. */
export function filterLawTexts(all: LawTextItem[], filter: LawFilter, q: string): LawTextItem[] {
  const words = q.trim().toLowerCase();
  return all
    .filter((x) => inFilter(x, filter))
    .filter((x) => !words || `${x.title} ${x.actName ?? ''}`.toLowerCase().includes(words));
}

export const lawCounts = (all: LawTextItem[]) => ({
  todo: all.filter((x) => inFilter(x, 'todo')).length,
  done: all.filter((x) => inFilter(x, 'done')).length,
  removed: all.filter((x) => inFilter(x, 'removed')).length,
});

/** The one question for this text, in plain words: what checking it means. */
export function checkQuestion(x: LawTextItem): { title: string; body: string; action: 'approve' | 'sampled' } | null {
  if (x.status === 'provisional')
    return {
      action: 'approve',
      title: 'Is this the right Act, in its current edition?',
      body: `A gap lookup chose this text by itself, so nobody has confirmed it is the Act teachers mean. Until you approve it, lectures and research mark lines from it “not yet reviewed”. Check the name and year, open the original, and read a few sections${x.missingSections.length ? '; the missing sections need a reload or an upload first' : ''}.`,
    };
  if (x.status === 'live' && !x.checked)
    return {
      action: 'sampled',
      title: 'Has someone read a sample of it?',
      body: 'This official text went live when it was loaded. Open a few sections and compare them with the original. When they match, mark it checked.',
    };
  return null;
}
