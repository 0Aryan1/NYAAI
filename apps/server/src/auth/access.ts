/**
 * Who may sign in, and as what (one rule for Google sign-in and the development sign-in):
 *  - an email on a list (ADMIN_EMAILS, LIBRARY_EDITOR_EMAILS, ALLOWED_EMAILS) may sign in with any Google account,
 *    and the list gives the role: admin first, then library editor, then teacher;
 *  - otherwise an email whose domain is in ALLOWED_EMAIL_DOMAINS may, through the college's invites (CNLU later).
 */
import type { TenantIdentity } from '@nyaai/db';
import type { Config } from '../config.ts';

export type AccessLists = Pick<
  Config,
  'ALLOWED_EMAILS' | 'LIBRARY_EDITOR_EMAILS' | 'ADMIN_EMAILS' | 'ALLOWED_EMAIL_DOMAINS'
>;

export const domainOf = (email: string) => email.trim().toLowerCase().split('@')[1] ?? '';

/** The role a listed email signs in with, or null when the email is on no list. */
export function listedRole(email: string, lists: AccessLists): TenantIdentity['role'] | null {
  const e = email.trim().toLowerCase();
  if (lists.ADMIN_EMAILS.includes(e)) return 'admin';
  if (lists.LIBRARY_EDITOR_EMAILS.includes(e)) return 'library_editor';
  if (lists.ALLOWED_EMAILS.includes(e)) return 'teacher';
  return null;
}

/** Any email list is in use (then the Google picker is not limited to one domain). */
export const listsInUse = (lists: AccessLists) =>
  lists.ALLOWED_EMAILS.length + lists.LIBRARY_EDITOR_EMAILS.length + lists.ADMIN_EMAILS.length > 0;

/** Its domain is one a college signs in with. */
export const domainAllowed = (email: string, lists: AccessLists) =>
  lists.ALLOWED_EMAIL_DOMAINS.map((d) => d.toLowerCase()).includes(domainOf(email));
