/**
 * A note's state in a list: "Reading…" while the worker reads it, "Could not read" if it failed, else its sections.
 */
import type { TeacherNote } from '@nyaai/shared';
import { Pill } from '@/shared/ui/pill';
import { busy } from './useNotes';

export function NoteStatus({ note }: { note: TeacherNote }) {
  if (busy(note)) return <Pill tone="grey">Reading…</Pill>;
  if (note.status === 'failed') return <Pill tone="danger">Could not read</Pill>;
  return (
    <span className="text-xs text-muted">
      {note.sections} {note.sections === 1 ? 'section' : 'sections'}
    </span>
  );
}
