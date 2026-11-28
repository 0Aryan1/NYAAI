# @nyaai/shared

The contract between the web app and the server: zod schemas for every request and answer, and the error codes with their HTTP status. Both sides parse with these, so they cannot disagree about a shape.

| File                                    | Holds                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `errors.ts`                             | `ErrorCode`, `HTTP_STATUS`, the `ApiError` shape `{ error: { code, message, details, traceId } }` |
| `auth.ts`, `home.ts`, `health.ts`       | sign-in options, the signed-in user, setup, Home                                                  |
| `lecture.ts`                            | prepare, build events, the Studio's slides and lines, citations, coverage, downloads, reports     |
| `course.ts`                             | courses, the plan, syllabus previews, class memory                                                |
| `library.ts`                            | the library editor's review, gaps, mappings, topics, uploads                                      |
| `notes.ts`, `explore.ts`, `research.ts` | her notes, Explore answers, research runs and briefs                                              |
| `index.ts`                              | everything above, plus small shared values (`lectureNo`, the Home choices)                        |

**Changing the API:** change the schema here first, then the server route and the web module that use it; typecheck shows every place that must follow.
