/**
 * Entry point of the API and the worker in one process: for a single small server (the pilot), where two processes
 * would only double the connections and memory. Separate processes (`main.api.ts`, `main.worker.ts`) still work.
 */
import { run } from './run.ts';

await run('all');
