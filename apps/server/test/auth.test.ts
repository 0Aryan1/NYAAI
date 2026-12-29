import { describe, expect, it } from 'vitest';
import type { Response } from 'express';
import { checkGoogleClaims } from '../src/auth/google.ts';
import { csrfValid, issueCsrf } from '../src/auth/csrf.ts';
import { readSession, signSession } from '../src/auth/session.ts';
import { listedRole, type AccessLists } from '../src/auth/access.ts';

const ok = { email: 'Teacher@CNLU.ac.in', email_verified: true, hd: 'cnlu.ac.in', sub: '123', name: 'Dr. Teacher' };
/** Sign-in by a college's domain only (CNLU later). */
const byDomain = (...domains: string[]): AccessLists => ({
  ALLOWED_EMAIL_DOMAINS: domains,
  ALLOWED_EMAILS: [],
  LIBRARY_EDITOR_EMAILS: [],
  ADMIN_EMAILS: [],
});
/** Sign-in by email list (the pilot). */
const pilot: AccessLists = {
  ALLOWED_EMAIL_DOMAINS: [],
  ALLOWED_EMAILS: ['teacher@gmail.com', 'both@gmail.com'],
  LIBRARY_EDITOR_EMAILS: ['editor@gmail.com', 'both@gmail.com'],
  ADMIN_EMAILS: ['admin@outlook.com'],
};

describe('Google claim checks (LLD §15.1)', () => {
  it('accepts a verified CNLU Workspace account', () => {
    expect(checkGoogleClaims(ok, byDomain('cnlu.ac.in'))).toEqual({
      ok: true,
      email: 'teacher@cnlu.ac.in',
      name: 'Dr. Teacher',
      sub: '123',
    });
  });
  it('rejects unverified emails, other domains, and a missing or different hd claim', () => {
    expect(checkGoogleClaims({ ...ok, email_verified: false }, byDomain('cnlu.ac.in'))).toMatchObject({
      reason: 'email_unverified',
    });
    expect(checkGoogleClaims({ ...ok, email: 'x@gmail.com', hd: undefined }, byDomain('cnlu.ac.in'))).toMatchObject({
      reason: 'domain_not_allowed',
    });
    expect(checkGoogleClaims({ ...ok, hd: undefined }, byDomain('cnlu.ac.in'))).toMatchObject({
      reason: 'hd_mismatch',
    });
    expect(checkGoogleClaims({ ...ok, hd: 'other.ac.in' }, byDomain('cnlu.ac.in'))).toMatchObject({
      reason: 'hd_mismatch',
    });
    expect(checkGoogleClaims({ email_verified: true }, byDomain('cnlu.ac.in'))).toMatchObject({
      reason: 'missing_claims',
    });
  });
  it('skips only the hd check when told to (development), never the domain or verification checks', () => {
    const gmail = { email: 'tester@gmail.com', email_verified: true, sub: '9' };
    expect(checkGoogleClaims(gmail, byDomain('gmail.com'), { requireHd: false })).toMatchObject({
      ok: true,
      email: 'tester@gmail.com',
    });
    expect(checkGoogleClaims(gmail, byDomain('gmail.com'))).toMatchObject({ reason: 'hd_mismatch' });
    expect(checkGoogleClaims(gmail, byDomain('cnlu.ac.in'), { requireHd: false })).toMatchObject({
      reason: 'domain_not_allowed',
    });
    expect(
      checkGoogleClaims({ ...gmail, email_verified: false }, byDomain('gmail.com'), { requireHd: false }),
    ).toMatchObject({ reason: 'email_unverified' });
  });
});

describe('sign-in by email list (the pilot)', () => {
  it('accepts any verified Google account on a list, with no hd claim, whatever its domain', () => {
    const gmail = { email: 'Teacher@Gmail.com', email_verified: true, sub: '7' };
    expect(checkGoogleClaims(gmail, pilot)).toMatchObject({ ok: true, email: 'teacher@gmail.com' });
    expect(checkGoogleClaims({ ...gmail, email: 'admin@outlook.com' }, pilot)).toMatchObject({ ok: true });
  });
  it('refuses an email on no list, and an unverified one even if listed', () => {
    expect(checkGoogleClaims({ email: 'stranger@gmail.com', email_verified: true, sub: '8' }, pilot)).toMatchObject({
      reason: 'not_invited',
    });
    expect(checkGoogleClaims({ email: 'teacher@gmail.com', email_verified: false, sub: '7' }, pilot)).toMatchObject({
      reason: 'email_unverified',
    });
  });
  it('gives the role from the lists: admin, then library editor, then teacher', () => {
    expect(listedRole('ADMIN@outlook.com', pilot)).toBe('admin');
    expect(listedRole('both@gmail.com', pilot)).toBe('library_editor');
    expect(listedRole('teacher@gmail.com', pilot)).toBe('teacher');
    expect(listedRole('stranger@gmail.com', pilot)).toBeNull();
  });
  it('a list and a domain together: listed people with any account, and the domain through its invites', () => {
    const both = { ...pilot, ALLOWED_EMAIL_DOMAINS: ['cnlu.ac.in'] };
    expect(checkGoogleClaims({ email: 'teacher@gmail.com', email_verified: true, sub: '7' }, both)).toMatchObject({
      ok: true,
    });
    expect(checkGoogleClaims(ok, both)).toMatchObject({ ok: true, email: 'teacher@cnlu.ac.in' });
    expect(checkGoogleClaims({ email: 'x@yahoo.com', email_verified: true, sub: '1' }, both)).toMatchObject({
      reason: 'domain_not_allowed',
    });
  });
});

describe('session and CSRF tokens', () => {
  const secret = 's'.repeat(32);
  const who = {
    userId: '00000000-0000-4000-8000-00000000000a',
    collegeId: '00000000-0000-4000-8000-000000000002',
    role: 'teacher' as const,
  };

  it('round-trips a session and rejects a tampered or foreign one', async () => {
    const token = await signSession(who, secret);
    expect(await readSession(token, secret)).toMatchObject(who);
    expect(await readSession(token, 't'.repeat(32))).toBeNull();
    // Change one character inside the signature. (Replacing the last two with "xx" passed about once in a thousand
    // runs: they could already be "xx", and the last base64 character carries only some bits of the signature.)
    const at = token.length - 10;
    const tampered = `${token.slice(0, at)}${token[at] === 'A' ? 'B' : 'A'}${token.slice(at + 1)}`;
    expect(await readSession(tampered, secret)).toBeNull();
  });

  it('binds the CSRF token to the user it was issued for', () => {
    let cookie = '';
    const res = { cookie: (_name: string, value: string) => (cookie = value) } as unknown as Response;
    issueCsrf(res, who.userId, secret, false);
    expect(csrfValid(cookie, who.userId, secret)).toBe(true);
    expect(csrfValid(cookie, '00000000-0000-4000-8000-00000000000b', secret)).toBe(false);
    expect(csrfValid(cookie, who.userId, 'x'.repeat(32))).toBe(false);
    expect(csrfValid(undefined, who.userId, secret)).toBe(false);
    expect(csrfValid('abc', who.userId, secret)).toBe(false);
    expect(csrfValid('abc.def', who.userId, secret)).toBe(false);
  });
});
