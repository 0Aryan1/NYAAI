/**
 * Prepares a hosted database (the pilot's Neon) for the migrations: what infra/postgres/init/00-roles.sql does for
 * the local Docker database, which runs as a superuser a host never gives us. Run it once, before `pnpm db:migrate`,
 * as the database's owner, a role named nyaai_owner (the row-level security policies and users_guard name it):
 * create that role in the host's console and make it own the database.
 *
 *   DATABASE_URL_MIGRATE=postgres://nyaai_owner:…@host/nyaai?sslmode=require \
 *   NYAAI_APP_PASSWORD=… NYAAI_WORKER_PASSWORD=… NYAAI_LIBRARY_PASSWORD=… pnpm db:roles
 *
 * Idempotent: makes nyaai_app, nyaai_worker and nyaai_library (login, bound by every policy: nobypassrls) or sets
 * their passwords again; adds the extensions; lets the three use the schema and, through default privileges, every
 * table, sequence and function the owner makes later. The passwords are read from the environment, never printed.
 */
import pg from 'pg';
import { ownerDatabaseUrl } from '../src/owner-url.ts';

const roles = [
  { name: 'nyaai_app', env: 'NYAAI_APP_PASSWORD' },
  { name: 'nyaai_worker', env: 'NYAAI_WORKER_PASSWORD' },
  { name: 'nyaai_library', env: 'NYAAI_LIBRARY_PASSWORD' },
] as const;

let url: string;
try {
  url = ownerDatabaseUrl();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const me = (await client.query<{ u: string }>('select current_user as u')).rows[0]!.u;
  if (me !== 'nyaai_owner')
    throw new Error(`connected as ${me}; run this as nyaai_owner (the policies and the migrations name that role).`);

  for (const role of roles) {
    const password = process.env[role.env]?.trim();
    const exists = !!(await client.query('select 1 from pg_roles where rolname = $1', [role.name])).rowCount;
    if (!exists && !password) throw new Error(`${role.env} is not set; ${role.name} needs a password to be made.`);
    const pw = password ? ` password ${client.escapeLiteral(password)}` : '';
    if (!exists) await client.query(`create role ${role.name} login nobypassrls${pw}`);
    else if (password) await client.query(`alter role ${role.name} login nobypassrls${pw}`);
    console.log(`${exists ? (password ? 'updated' : 'kept') : 'made'} ${role.name}`);
  }

  await client.query('grant usage on schema public to nyaai_app, nyaai_worker, nyaai_library');
  for (const ext of ['vector', 'pg_trgm', 'citext']) await client.query(`create extension if not exists ${ext}`);
  for (const sql of [
    'grant select, insert, update, delete on tables to nyaai_app, nyaai_worker, nyaai_library',
    'grant usage, select on sequences to nyaai_app, nyaai_worker, nyaai_library',
    'grant execute on functions to nyaai_app, nyaai_worker, nyaai_library',
  ])
    await client.query(`alter default privileges for role nyaai_owner in schema public ${sql}`);
  console.log('extensions and default privileges set; next: pnpm db:migrate');
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
