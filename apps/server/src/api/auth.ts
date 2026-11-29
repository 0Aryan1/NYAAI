/**
 * Auth group (LLD §4.2): Google sign-in, the development-only stub login, logout, and the options the
 * login page needs. Users are looked up through the narrow security-definer helpers, because no identity
 * exists yet at sign-in (LLD §3.7).
 */
import express, { type Response } from 'express';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import { AuthOptions, DevLoginRequest } from '@nyaai/shared';
import type { TenantIdentity } from '@nyaai/db';
import type { Config } from '../config.ts';
import { AppError } from '../errors.ts';
import { readSession, SESSION_COOKIE, sessionCookieOptions, signSession } from '../auth/session.ts';
import { CSRF_COOKIE, csrfValid, issueCsrf } from '../auth/csrf.ts';
import { FLOW_COOKIE, checkGoogleClaims, type GoogleSignIn } from '../auth/google.ts';
import { signInLimit } from '../middleware/rate-limit.ts';
import { domainAllowed, listedRole, listsInUse } from '../auth/access.ts';

interface FoundUser {
  id: string;
  college_id: string;
  role: TenantIdentity['role'];
  status: string;
}

type SignInResult = { ok: true; who: TenantIdentity } | { ok: false; reason: 'not_invited' | 'removed' };

/**
 * A listed email (auth/access.ts): its account, made in the pilot college at the first sign-in, with the role the lists
 * give it now. Otherwise the existing user, or an open invite turned into a user on first sign-in.
 */
async function findOrAcceptUser(
  pool: pg.Pool,
  email: string,
  name: string,
  googleSub: string | null,
  config: Config,
): Promise<SignInResult> {
  // One spelling of each address, whichever sign-in it came through (Google gives it lower-cased; a typed one may not).
  email = email.trim().toLowerCase();
  const role = listedRole(email, config);
  let row: FoundUser | undefined;
  if (role)
    row = (
      await pool.query<FoundUser>('select * from auth_admit($1, $2, $3, $4, $5)', [
        email,
        name,
        googleSub,
        role,
        config.PILOT_COLLEGE_NAME,
      ])
    ).rows[0];
  else {
    row = (await pool.query<FoundUser>('select * from auth_find_user($1)', [email])).rows[0];
    row ??= (await pool.query<FoundUser>('select * from auth_accept_invite($1, $2, $3)', [email, name, googleSub]))
      .rows[0];
  }
  if (!row) return { ok: false, reason: 'not_invited' };
  if (row.status !== 'active') return { ok: false, reason: 'removed' };
  return { ok: true, who: { userId: row.id, collegeId: row.college_id, role: row.role } };
}

/**
 * The development sign-in follows the same rule as Google sign-in; with no list and no domain set (a fresh checkout),
 * every invited dev account may sign in, as before.
 */
export function devSignInAllowed(email: string, config: Config): boolean {
  if (!listsInUse(config) && config.ALLOWED_EMAIL_DOMAINS.length === 0) return true;
  return listedRole(email, config) !== null || domainAllowed(email, config);
}

export interface AuthRouterDeps {
  config: Config;
  pool: pg.Pool;
  redis: Redis;
  google: GoogleSignIn | null;
}

export function authRouter({ config, pool, redis, google }: AuthRouterDeps) {
  const r = express.Router();
  const production = config.NODE_ENV === 'production';
  const devLogin = config.DEV_LOGIN && config.NODE_ENV === 'development';

  async function startSession(res: Response, who: TenantIdentity) {
    res.cookie(SESSION_COOKIE, await signSession(who, config.SESSION_SECRET), sessionCookieOptions(production));
    issueCsrf(res, who.userId, config.CSRF_SECRET, production);
  }

  r.get('/auth/options', (_req, res) => {
    res.json(AuthOptions.parse({ google: google !== null, devLogin }));
  });

  if (devLogin) {
    r.post('/auth/dev-login', signInLimit(redis, config.SIGNIN_LIMIT_PER_MIN), async (req, res) => {
      const { email } = DevLoginRequest.parse(req.body);
      if (!devSignInAllowed(email, config)) {
        throw new AppError('FORBIDDEN', 'This email is not on the list of people who may sign in.');
      }
      const result = await findOrAcceptUser(pool, email, email.split('@')[0]!, null, config);
      if (!result.ok) {
        throw new AppError(
          'FORBIDDEN',
          result.reason === 'removed' ? 'Your access has ended.' : 'This email has not been invited yet.',
        );
      }
      await startSession(res, result.who);
      res.status(204).end();
    });
  }

  r.get('/auth/google', signInLimit(redis, config.SIGNIN_LIMIT_PER_MIN), async (_req, res) => {
    if (!google) throw new AppError('SERVICE_UNAVAILABLE', "Google sign-in isn't set up yet.");
    const { url, flowCookie } = await google.start();
    res.cookie(FLOW_COOKIE, flowCookie, {
      httpOnly: true,
      secure: production,
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(302, url);
  });

  r.get('/auth/google/callback', signInLimit(redis, config.SIGNIN_LIMIT_PER_MIN), async (req, res) => {
    const fail = (reason: string) =>
      res.redirect(302, `${config.WEB_ORIGIN}/login?error=${encodeURIComponent(reason)}`);
    if (!google) return fail('not_configured');
    const flow = req.cookies?.[FLOW_COOKIE] as string | undefined;
    res.clearCookie(FLOW_COOKIE, { path: '/api/v1/auth' });
    if (!flow) return fail('expired');
    let claims;
    try {
      claims = await google.finish(new URL(req.originalUrl, config.WEB_ORIGIN), flow);
    } catch (err) {
      req.log?.warn({ err }, 'google sign-in failed');
      return fail('google_failed');
    }
    const check = checkGoogleClaims(claims, config, { requireHd: !config.GOOGLE_SKIP_HD_CHECK });
    if (!check.ok) return fail(check.reason);
    const result = await findOrAcceptUser(pool, check.email, check.name, check.sub, config);
    if (!result.ok) return fail(result.reason);
    await startSession(res, result.who);
    res.redirect(302, `${config.WEB_ORIGIN}/`);
  });

  /**
   * Sign out. While her session is valid, the CSRF token must come with it (another site cannot sign her out); a
   * session that has already expired or is gone has nothing to protect, so its cookies are simply cleared.
   */
  r.post('/auth/logout', async (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    const session = token ? await readSession(token, config.SESSION_SECRET) : null;
    const cookie = req.cookies?.[CSRF_COOKIE] as string | undefined;
    if (
      session &&
      (!cookie || req.get('x-csrf-token') !== cookie || !csrfValid(cookie, session.userId, config.CSRF_SECRET))
    )
      throw new AppError('FORBIDDEN', 'Your page is out of date. Please reload and try again.');
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.clearCookie(CSRF_COOKIE, { path: '/' });
    res.status(204).end();
  });

  return r;
}
