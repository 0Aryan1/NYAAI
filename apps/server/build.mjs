/**
 * Production build of the server: one ES module per entry point in dist/, for plain `node` (no tsx at run time).
 *  - Our code and the workspace packages (@nyaai/*, which ship TypeScript source) are bundled.
 *  - The server's own npm dependencies stay external: they load from node_modules as in development (pdf.js, jsdom,
 *    pdfkit, the AWS SDK, BullMQ…), and a package two parts share (zod) stays one copy. A workspace package's own
 *    dependency the server does not list (drizzle-orm) is bundled, since node_modules beside dist/ would not hold it.
 * Also the migration runner (dist-scripts/migrate.js), so a server image can apply migrations with no repo or tsx: the
 * image keeps the SQL files in /app/migrations, where the runner looks (../migrations from its own folder).
 * Usage: node build.mjs  (pnpm --filter @nyaai/server build)
 */
import { readFile, rm } from 'node:fs/promises';
import process from 'node:process';
import { URL } from 'node:url';
import { build } from 'esbuild';

const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.entries(pkg.dependencies ?? {})
  .filter(([, version]) => !String(version).startsWith('workspace:'))
  .flatMap(([name]) => [name, `${name}/*`]);

await rm(new URL('./dist/', import.meta.url), { recursive: true, force: true });
const result = await build({
  entryPoints: ['src/main.api.ts', 'src/main.worker.ts', 'src/main.all.ts'],
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external,
  sourcemap: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'info',
});
await rm(new URL('./dist-scripts/', import.meta.url), { recursive: true, force: true });
await build({
  entryPoints: ['../../packages/db/scripts/migrate.ts'],
  outdir: 'dist-scripts',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external,
  logLevel: 'warning',
});
const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
process.stdout.write(
  `server built: dist/ (${Math.round(bytes / 1024)} kB, ${external.length / 2} packages external)\n`,
);
