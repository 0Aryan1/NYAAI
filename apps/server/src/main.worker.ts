/** Entry point of the worker process (the API is `main.api.ts`; both in one process is `main.all.ts`). */
import { run } from './run.ts';

await run('worker');
