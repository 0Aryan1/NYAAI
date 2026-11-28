# @nyaai/checker-rules

The checks every lecture line passes before it is shown as supported, and the coverage rules. Pure TypeScript: no database, no network.

- **`checks.ts`:** the code checks of the ten (LLD §8.3): C1 source supplied, C2 the words are in the source, C3 names, years and sections match, C4 quotations exact, C5 old-to-new law link signed, C6 right kind of source, C7 the court's own reasoning, C8 case status. C9 (does the source support the line) and C10 (a second check for high-risk lines) are Claude's, run by the server. `decide()` turns the results into supported, yellow or grey; `riskOf()` says which lines get the second check.
- **`coverage.ts`:** matches what the cited sections contain against what the lecture's lines rest on, and scores it.
- **`normalise.ts`:** compares text however it was typed (spaces, dashes, curly quotes).

A line that fails a check is never dropped silently: it is marked for the teacher to verify.
