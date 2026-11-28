# @nyaai/legal

How NYAAI reads the law: splitting Acts and judgments by their legal structure, recognising citations, sections and case names, and comparing them. Pure TypeScript: no database, no network, so it is fast to test and safe to change.

| Module                                                   | Does                                                                                                                                     |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `statute.ts`, `patterns.ts`, `clean.ts`                  | split an Act or the Constitution into sections, sub-sections, provisos and explanations by their line markers (never by character count) |
| `judgment.ts`, `pdf-judgment.ts`, `kanoon.ts`, `escr.ts` | split a judgment into numbered paragraphs, from Indian Kanoon, the official e-SCR reports or a PDF                                       |
| `query.ts`                                               | find exact references (sections, articles, Acts) in a question                                                                           |
| `courts.ts`                                              | the list of court names a judgment's metadata must match                                                                                 |
| `standing.ts`                                            | a source's standing: how much weight a careful teacher would give it                                                                     |
| `same-case.ts`, `compare.ts`                             | tell whether a judgment is a second copy of one the library holds, and compare two copies                                                |
| `case-links.ts`                                          | which topics a leading case belongs to, from a course pack's note on it                                                                  |
| `coverage.ts`                                            | what a section contains that a lecture should cover (provisos, exceptions, explanations, clauses)                                        |
| `course.ts`, `syllabus.ts`                               | course memory (what the class has been taught) and a course plan read from a syllabus                                                    |
| `gaps.ts`, `notes.ts`                                    | what a thin search was missing (library gaps); a teacher's notes read into blocks                                                        |

Tests sit beside each module; fixtures (real Act and judgment text) are in `test/fixtures`.
