# The 2024 test load, measured (library plan step 15)

For the owner's decision in step 16: should NYAAI load the whole Supreme Court Reports collection, and how?
Measured on 30 December 2026 from the load of all 2024 judgments (step 14). Projections scale the 2024 figures
by printed pages, which is how both the text and the cost grow.

## What the 2024 load did

| Measure                                      | 2024 result                                              |
| -------------------------------------------- | -------------------------------------------------------- |
| Judgments in the catalogue                   | 782 (18,921 printed pages)                               |
| Loaded                                       | 780 (2 already held); 0 failed after one fix             |
| Ready for teachers                           | 750                                                      |
| Waiting for the library editor               | 30 (29 where the catalogue and the PDF disagree, 1 scan) |
| Paragraphs                                   | 31,047 (about 40 per judgment)                           |
| Paragraph numbers taken from the court's own | 756 of 780 judgments (97%)                               |
| Reporter's headnote found                    | 777 of 780                                               |
| Catalogue errors (citation or date)          | 29 of 780 (3.7%); 24 are December dates one day early    |

## Time

| Stage                              | One at a time (measured) | Side by side, 8 at once                         |
| ---------------------------------- | ------------------------ | ----------------------------------------------- |
| Download, check citations, split   | 5 minutes                | not needed                                      |
| Search indexing (Voyage)           | 107 minutes              | about 20–25 minutes (Voyage measured 5× faster) |
| Paragraph labelling (Claude batch) | 4–60 minutes a batch     | the same (Anthropic runs batches)               |

Side by side is now built (`--parallel 8`). It uses about a quarter of the account's Voyage limit (3M tokens a
minute).

## Cost

| Item                                  | 2024 actual                                                       | Per 1,000 printed pages              |
| ------------------------------------- | ----------------------------------------------------------------- | ------------------------------------ |
| Claude labelling (half-price batches) | US$1.05 (about US$0.85 without the re-sent paragraphs, now fixed) | about US$0.045                       |
| Voyage indexing                       | 11.0M tokens, free (US$1.32 at list price)                        | 0.58M tokens (US$0.07 at list price) |
| Database space                        | about 550 MB                                                      | about 29 MB                          |

Voyage free tokens left for voyage-law-2: about 32.6M of 50M.

## Label quality

| Measure                                                      | 2024 result                                                                                                                                  |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Paragraphs left "not sure" (never used for "the Court held") | 5,207 (17%)                                                                                                                                  |
| Judgments more than half "not sure"                          | 16 of 780                                                                                                                                    |
| Paragraphs the rules guessed are the decision                | 1,889                                                                                                                                        |
| … and Claude agreed (second key)                             | 1,476 (78%); the other 413 are "not sure"                                                                                                    |
| Judgments with no paragraph labelled the decision            | 12                                                                                                                                           |
| Judgments whose opinions were misread (no usable majority)   | 8, including the two landmark cases of 2024: Electoral Bonds (ADR v. Union of India) and SC/ST sub-classification (Punjab v. Davinder Singh) |
| Agreement with the editor                                    | not measured: she has checked no 2024 judgment yet                                                                                           |

A misread opinion cannot put a wrong "held" line in a lecture (only the majority's paragraphs can support one),
but it makes those judgments useless for "held" until fixed.

## The finding that changes the plan: every report before 2018 is a scan

Six PDFs sampled from each of 16 years: all 78 from 1955 to 2017 are scans (pictures of printed pages with
machine-read text); all 18 from 2018 to 2021 are digital text. Scans have reading errors, so the library holds
each scanned judgment back for the editor ("not yet reviewed") until she checks it.

| Years     | Judgments  | Printed pages | Kind of PDF |
| --------- | ---------- | ------------- | ----------- |
| 1950–1979 | 11,388     | 147,820       | scans       |
| 1980–1999 | 10,056     | 124,320       | scans       |
| 2000–2017 | 15,213     | 252,331       | scans       |
| 2018–2026 | 6,963      | 158,271       | digital     |
| **All**   | **43,620** | **682,742**   |             |

## The choices for step 16

| Option              | What                                                                                                                                                              | Claude          | Voyage (beyond the free tokens) | Database            | Time (8 at once)  | For the editor                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------- | ------------------- | ----------------- | --------------------------------------------------------------------------------- |
| **A**               | All digital years, 2018–2026 (6,963 judgments; 2024 done)                                                                                                         | about US$6 more | about 48M tokens, about US$6    | about 4.6 GB in all | about 3–4 hours   | about 230 catalogue disagreements                                                 |
| **B**               | Everything, 1950–2026 (43,620 judgments)                                                                                                                          | about US$30     | about 360M tokens, about US$43  | about 20 GB         | about 13–15 hours | 36,657 scans held back, plus catalogue disagreements: not workable for one editor |
| **C** (recommended) | A, then only the older judgments that matter: the course packs' leading cases and the old cases that modern judgments cite (step 19's citation map), each checked | A plus a little | A plus a little                 | about 5 GB          | A plus a little   | a few hundred, chosen                                                             |

Costs are estimates from 2024 scaled by pages; older reports may label differently. A database of 5 GB or more is
past a free hosting plan (step 22).

## To fix before more loading

1. Opinions misread in large benches (8 judgments in 2024): the opinion reader takes names inside quotations
   ("Francisco") and "Per …" lines from quoted judgments as new opinions, and misses the Chief Justice's majority.
2. A sample of 2024 judgments checked by the editor, to measure label accuracy on new material.

Already fixed in step 15: a paragraph Claude has answered "not sure" is not sent again; loads can run side by side.
