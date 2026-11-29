/**
 * Runs the API, the worker, or both in one process (`main.api.ts`, `main.worker.ts`, `main.all.ts`): reads and checks
 * the settings, starts each part, and on SIGINT/SIGTERM stops them in order (the worker first, so the jobs it holds
 * finish or go back to the queue; then the API) before exiting. A setting a part cannot run without stops the process
 * with that message.
 */
import { loadConfig } from './config.ts';
import { createLogger } from './logger.ts';
import { startApi, type Running } from './start-api.ts';
import { startWorker, WorkerConfigError } from './start-worker.ts';

export async function run(role: 'api' | 'worker' | 'all'): Promise<void> {
  const config = { ...loadConfig(), APP_ROLE: role };
  const logger = createLogger(config);
  const parts: Running[] = [];
  try {
    // The worker is stopped first, so it is listed first.
    if (role !== 'api') parts.push(await startWorker(config, logger));
    if (role !== 'worker') parts.push(startApi(config, logger));
  } catch (err) {
    if (err instanceof WorkerConfigError) {
      logger.fatal(err.message);
      process.exit(1);
    }
    throw err;
  }

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    for (const p of parts) await p.stop();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}
