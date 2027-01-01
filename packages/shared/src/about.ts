import { z } from 'zod';

/**
 * GET /about/sources: where the library's documents come from, each place's credit as its terms ask for it, and the
 * logo some terms require beside it (Indian Kanoon's "powered by IKanoon", migration 0041), with how many documents.
 */
export const SourceCredits = z.object({
  sources: z.array(
    z.object({
      credit: z.string(),
      /** The logo by name ('ikanoon'); the web app holds the image, unaltered. */
      creditLogo: z.string().nullable(),
      works: z.number().int(),
    }),
  ),
});
export type SourceCredits = z.infer<typeof SourceCredits>;
