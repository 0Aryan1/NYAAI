/** Her notes (DATA-5) as the screens read them: a page at a time, refreshed while one is still being read. */
import type { TeacherNote, TeacherNoteList } from '@nyaai/shared';
import { api, queryKeys } from '@/shared/api/client';
import { usePagedList } from '@/shared/hooks/usePagedList';

export const busy = (n: TeacherNote) => n.status === 'queued' || n.status === 'reading';
const notesOf = (p: TeacherNoteList) => p.notes;

/**
 * Her notes, newest first, a page at a time ("Show more" adds the next), refreshed every two seconds while one on
 * screen is still being read. The notes page, the picker on Prepare and Prepare's waiting check share these pages.
 */
export function useNotes() {
  return usePagedList({
    queryKey: queryKeys.notes,
    fetchPage: api.notes,
    itemsOf: notesOf,
    refetchInterval: (pages) => (pages?.some((p) => p.notes.some(busy)) ? 2000 : false),
  });
}

/** Ticked notes that are not ready yet (Prepare waits for them). She ticked them in the picker, so they are loaded. */
export function waitingNotes(all: TeacherNote[] | undefined, selected: string[]): TeacherNote[] {
  return (all ?? []).filter((n) => selected.includes(n.id) && n.status !== 'ready');
}
