/** GET /health: the API's status and its dependencies'. */
import { z } from 'zod';

export const DependencyStatus = z.enum(['ok', 'down']);
export const HealthResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  db: DependencyStatus,
  redis: DependencyStatus,
  pgvector: z.string().nullable(),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** GET /health/live: the process answers. It touches no dependency, so frequent checks let the database sleep. */
export const LiveResponse = z.object({
  status: z.literal('ok'),
  version: z.string(),
});
export type LiveResponse = z.infer<typeof LiveResponse>;
