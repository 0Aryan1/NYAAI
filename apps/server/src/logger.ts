import { createRequire } from 'node:module';
import pino from 'pino';
import type { Config } from './config.ts';

/** pino-pretty is a development dependency: the production image runs without it, even with NODE_ENV=development. */
function prettyInstalled(): boolean {
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

/** Structured JSON logs (LLD §15.2). Secrets, cookies and slide text are redacted. */
export function createLogger(config: Pick<Config, 'LOG_LEVEL' | 'NODE_ENV' | 'APP_ROLE'>) {
  return pino({
    level: config.LOG_LEVEL,
    base: { role: config.APP_ROLE },
    redact: {
      paths: [
        'req.headers.cookie',
        'req.headers.authorization',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
        '*.body',
        '*.text',
      ],
      censor: '[redacted]',
    },
    ...(config.NODE_ENV === 'development' && prettyInstalled()
      ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss' } } }
      : {}),
  });
}
export type Logger = ReturnType<typeof createLogger>;
