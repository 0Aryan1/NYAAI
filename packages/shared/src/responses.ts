import { z } from 'zod';

/**
 * Small response shapes shared by several endpoints (LLD §4): every response the API sends is parsed against a
 * shared schema, so the web app and the server can never disagree on its shape.
 */

/** 201: a new resource was made; its id. */
export const Created = z.object({ id: z.uuid() });
export type Created = z.infer<typeof Created>;

/** 202: the work was queued; the job's id (to follow its progress). */
export const JobAccepted = z.object({ jobId: z.string() });
export type JobAccepted = z.infer<typeof JobAccepted>;

/**
 * Lists that grow are paged by keyset (`?cursor=&limit=`): the cursor holds the last row's sort values, so the next
 * page starts right after it however many rows came before, and a row added meanwhile never repeats or shifts one.
 * The next page's cursor, or null on the last page.
 */
export const NextCursor = z.string().nullable().default(null);

/** The paging part of a list's query string: an opaque cursor from the previous page, and how many rows to send. */
export const PageQuery = z.object({
  cursor: z.string().max(4000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type PageQuery = z.infer<typeof PageQuery>;
