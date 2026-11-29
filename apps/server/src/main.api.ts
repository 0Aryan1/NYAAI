/** Entry point of the API process (the worker is `main.worker.ts`; both in one process is `main.all.ts`). */
import { run } from './run.ts';

await run('api');
