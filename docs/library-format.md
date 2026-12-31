# Library standard format (design, 2026-12-29)

Step 4 of the library plan (see the "Library plan" section of `docs/tasks.md`). One shape that every document in the
library fits into, whatever its source: an Act and its amendments, the Constitution, a Supreme Court, High Court,
tribunal or English judgment, a rule or circular, a Constituent Assembly debate, a Law Commission or committee report,
a scholarly paper, and the teacher's own material. Built in step 5; this note decides what it holds and why.

Inputs: the source survey (`docs/library-sources.md`, "What this means for the standard format"), the cleaned SQLite
library (`docs/memory.md`, 2026-12-28), and today's schema (`sources`, `chunks`, `source_copies`, `case_treatments`).

## Decision: extend today's tables, never replace them

Search, the ten checks, citations, evidence tables and re-checks all point at `sources` and `chunks` ids. A new set of
tables would break every one of them. So the format is **additive**: new columns with safe defaults, new enum values
and three new tables, in one migration, with today's rows filled in (step 5). Nothing is renamed or dropped.

## The six parts

| Part           | What it is                                                           | Table                       | Analogy                     |
| -------------- | -------------------------------------------------------------------- | --------------------------- | --------------------------- |
| **Work**       | The legal thing itself: one judgment, one Act, one report, one paper | `sources` (one row a work)  | A book                      |
| **Copy**       | A file of that work from one place (eSCR, Kanoon, India Code, a PDF) | `source_copies`             | One printing of the book    |
| **Unit**       | A piece cut by the law's own structure (section, Article, paragraph) | `chunks`                    | A chapter                   |
| **Version**    | A unit's wording for a span of dates (laws only)                     | `chunks` rows sharing a key | Editions of a chapter       |
| **Identifier** | Every name the work is known by (SCR, neutral citation, CNR, DOI…)   | `source_identifiers` (new)  | ISBNs and catalogue numbers |
| **Link**       | One work pointing at another (cites, amends, appeals from…)          | `source_links` (new)        | A bibliography              |

Plus one bookkeeping table, `ingest_runs` (new), recording every load (built in step 12).

## 1. Work (`sources`)

Kept: `type`, `origin`, `title`, `citation`, `court`, `court_level`, `bench_size`, `decided_on`, `act_name`,
`act_year`, `jurisdiction`, `language`, `status`, `roles_sampled`, `holding_note`, `scanned`, `maybe_same_as`,
`missing_sections`, privacy columns.

Added:

| Column          | Type                 | Why                                                                                               |
| --------------- | -------------------- | ------------------------------------------------------------------------------------------------- |
| `authority`     | enum (below)         | What the work may prove. Drives check C6 and search filters                                       |
| `work_key`      | text, unique         | Stable address of the work (below); survives reloads and copy swaps                               |
| `dated_on`      | date                 | The work's main date, whatever its kind (decided, assented, published, sitting, notified)         |
| `date_kind`     | enum                 | Which kind `dated_on` is. `decided_on` stays for judgments, so today's code keeps working         |
| `decision_kind` | enum, judgments only | `judgment`, `order`, `reference_answered`, `procedural`. Procedural orders stay out of research   |
| `reportable`    | boolean, judgments   | eSCR holds reportable judgments only; others come from the court site later                       |
| `subjects`      | text[]               | `company`, `constitutional`, …; set by code from the Acts a work applies, confirmed by the expert |
| `use_scope`     | enum                 | The strictest scope of the copy in use (section 5). Search filters on it                          |
| `details`       | jsonb, Zod per type  | Fields only one kind has (below). Validated by a schema per type in `packages/shared`             |
| `load_run_id`   | uuid → `ingest_runs` | Which load last wrote this work                                                                   |

New `source_type` values: `regulation`, `circular`, `amending_act`, `debate`, `law_commission_report`,
`committee_report`, `paper`. (`act`, `rule`, `constitution`, `judgment`, `notification`, `teacher_note`,
`teacher_slides`, `reading`, `news`, `web` stay.)

New `source_origin` values: `escr`, `ecourts`, `nclt`, `nclat`, `ibbi`, `mca`, `sebi`, `legislative_dept`,
`lok_sabha`, `law_commission`, `publisher`. The AWS mirrors are not origins: the origin is the official site the
mirror copies (eSCR, eCourts), and the mirror is recorded on the copy (section 2).

`details` by type:

| Type                                     | `details` fields                                                                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| judgment                                 | `bench[]`, `author`, `disposal`, `caseNumbers[]` (connected appeals), `lowerCourt {court, caseNo, decidedOn}`, `actsListed[]`, `keywords[]`, `issue` |
| act, amending_act                        | `actNo`, `actYear`, `assentedOn`, `shortTitle`, `ministry`                                                                                           |
| constitution                             | `asOn` (the date of the consolidated text)                                                                                                           |
| rule, regulation, circular, notification | `issuedBy`, `number`, `underAct`, `underSection`, `gazetteRef`                                                                                       |
| debate                                   | `volume`, `sittingOn`, `sittingNo`                                                                                                                   |
| law_commission_report                    | `reportNo`, `commission` (First…Twenty-third), `submittedOn`, `subject`                                                                              |
| committee_report                         | `committee`, `chair`, `submittedOn`                                                                                                                  |
| paper                                    | `authors[]`, `journal`, `volume`, `issue`, `pages`, `doi`, `oaStatus`                                                                                |

### Authority: what each kind of work may prove

| `authority`         | Works                                                              | May support                                                                                                        |
| ------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `law`               | Act, Constitution, rule, regulation, notification with force       | Every claim type                                                                                                   |
| `binding_precedent` | Supreme Court judgment                                             | Every claim type                                                                                                   |
| `precedent`         | High Court, tribunal                                               | Every claim type; the line names the court                                                                         |
| `foreign_precedent` | English and other foreign judgments                                | Every claim type; the line says it is persuasive in India                                                          |
| `guidance`          | Circulars, FAQs, regulators' clarifications                        | Every claim type except `holding`; the line names the issuer                                                       |
| `interpretive_aid`  | Debates, Law Commission and committee reports, Objects and Reasons | **Only** new claim type `history` ("The Commission recommended…", "In the Assembly, Dr Ambedkar said…") and quotes |
| `opinion`           | Scholarly papers                                                   | **Only** new claim type `opinion` ("Professor X argues…"), naming the author                                       |
| `own_material`      | The teacher's notes and slides                                     | `example` and `fact` only (today's rule)                                                                           |
| `not_evidence`      | News, web                                                          | `news_report` only (today's rule)                                                                                  |

**Why this matters now:** today C6 lets any type other than news, web and teacher notes support a statement of law.
A paper or a Law Commission report loaded as `reading` would pass C6 for "The law is…". The new claim types and the C6
rows above are built in step 9 and must ship **before** any debate, report or paper is loaded for teachers.

### Work keys (stable addresses)

| Work                   | `work_key`                                                            |
| ---------------------- | --------------------------------------------------------------------- |
| Companies Act, 2013    | `in/act/2013-18` (Act No. 18 of 2013)                                 |
| IBC, 2016              | `in/act/2016-31`                                                      |
| Constitution of India  | `in/constitution`                                                     |
| Supreme Court judgment | `in/sc/2024-insc-735` (neutral citation; else `in/sc/scr/1955-1-481`) |
| High Court judgment    | `in/hc/<court>/<cnr>`                                                 |
| Law Commission report  | `in/lci/223`                                                          |
| Assembly sitting       | `in/cad/1948-11-04`                                                   |
| Paper                  | `doi/10.xxxx/yyyy`                                                    |

## 2. Copy (`source_copies`)

Today it holds where a copy came from and how far it agrees with the text in use. Added:

| Column                      | Why                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| `via`                       | The mirror the file came through, e.g. `aws:indian-supreme-court-judgments`, with its own licence       |
| `text_origin`               | enum: `born_digital`, `official_text_layer` (the court's machine-read scan), `our_ocr`, `html`, `typed` |
| `text_quality`              | numeric 0–1 (share of words in an English word list; broken words for judgments)                        |
| rights columns              | section 5                                                                                               |
| `fetched_at`, `load_run_id` | When and by which load                                                                                  |

`sources.scanned` stays and becomes "the copy in use has `text_origin` other than `born_digital` / `html` / `typed`".
Quote matching (C4) is loose for scanned text, and the slide shows "machine-read".

## 3. Unit (`chunks`)

Kept: everything (structure fields, `opinion`, `para_role`, `page_no`, validity, `amendments`, embedding, status).

Added:

| Column       | Why                                                                                                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unit_key`   | Stable address: `work_key` + structure path, e.g. `in/act/2013-18/s/2/cl/20`, `in/constitution/art/19/cl/1/sub/a`, `in/sc/2024-insc-735/p/12`, `in/lci/223/para/3.12`, `in/cad/1948-11-04/turn/14`. Citations lock to it (plan item "pointer safety") |
| `part`       | Judgments: `judgment` (the court's words), `editorial` (headnotes, issue, keywords: the Court's editors or a publisher), `record` (counsel, jurisdiction lines, case-arising-from). Only `judgment` may support `holding`                             |
| `speaker`    | Debates: who spoke                                                                                                                                                                                                                                    |
| `changed_by` | Law versions: the amending Act's source (section 4)                                                                                                                                                                                                   |

New `kind` values: `record`, `speech` (one speaker's turn in a sitting), `report_paragraph`, `paper_paragraph`,
`schedule`, `form`. Existing `headnote` is the editorial kind.

**Cutting rules by type (never by character count; rules.md §1):**

| Type                              | Unit                                                                                                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Act, rule, regulation             | Section / rule / regulation, children at sub-sections; provisos and explanations stay attached (today's splitter)                                                  |
| Constitution                      | Article, children at clauses (today's splitter); Schedules by paragraph                                                                                            |
| Judgment                          | Court's numbered paragraph; else the block between headings and blank lines (today's splitter). The end of the previous case on page 1 is never a unit of this one |
| Debate                            | One speaker's turn; long turns split at paragraphs, each child repeating the speaker and date                                                                      |
| Law Commission / committee report | The report's numbered paragraph (3.12); else the paragraph under its chapter heading, with PDF pages                                                               |
| Paper                             | Paragraph under its section heading, with PDF pages. The SQLite copy's ~1,000-character chunks are re-cut                                                          |

Embeddings: `judgment` and `editorial` parts are embedded (headnotes help **find** a case, then the court's paragraph
is cited); `record` units are not (keyword search only). Smaller vectors (`halfvec`) are decided in step 21.

## 4. Version (laws only)

A law unit's wording for a span of dates. Every version is its own `chunks` row with the same `unit_key`; nothing is
overwritten (LLD §6.3).

| Column (exists / added)  | Meaning                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `valid_from`, `valid_to` | The dates this wording was **in force** (not the date the amending Act was passed)       |
| `law_status`             | `in_force`, `amended`, `repealed`, `not_applicable`, + new `not_yet_in_force`, `omitted` |
| `version_of` (added)     | The `unit_key` (same as its own; kept for clarity in exports)                            |
| `changed_by` (added)     | The amending Act's source id and section, e.g. the IBC (Amendment) Act, 2026             |
| `amendments` (exists)    | The footnotes as printed ("Subs. by Act 26 of 2026, s. 4, w.e.f. …")                     |

Example: a section substituted by the IBC (Amendment) Act, 2026 has two rows: the 2016 wording (`valid_to` 25 May
2026, `amended`) and the 2026 wording (`valid_from` 26 May 2026, `in_force`). A section the 2026 Act inserted but the
Government has not yet brought into force is `not_yet_in_force`, and search shows it only for "what will the law be"
questions. Article 31, omitted by the Forty-fourth Amendment, keeps its old text with `omitted` and its end date.

## 5. Rights (on each copy; the strictest copy in use sets `sources.use_scope`)

| Column             | Example values                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `licence`          | `cc-by-4.0`, `cc-by-nc-4.0`, `cc-by-nd-4.0`, `gov-reuse-with-credit`, `permission-needed`, `permission-granted`, `all-rights-reserved`, `editor-upload` |
| `credit`           | The exact words to show, e.g. "Source: Supreme Court Reports (eSCR), Supreme Court of India"                                                            |
| `use_scope`        | `any`, `non_commercial`, `testing_only`, `blocked`                                                                                                      |
| `may_store`        | Whether we may keep the file (BAILII: no)                                                                                                               |
| `may_adapt`        | Whether we may summarise or rewrite (ND licences: no; quotes only)                                                                                      |
| `permission_ref`   | The email or letter granting permission, and its date                                                                                                   |
| `licence_evidence` | Where the licence was read (URL or the stored PDF), and when                                                                                            |

Teachers see `any`, `non_commercial` and `testing_only`; `testing_only` carries a "permission pending" label, and
`blocked` is never shown (owner, 2026-12-29: NYAAI is not used commercially, and testing-only material is shown to the
teacher with a label). Today: Law Commission and Debates are `testing_only` until permission; eSCR is `any` with
credit.

## 6. Identifiers (`source_identifiers`, new)

`(source_id, scheme, value, normalized, is_primary)`; schemes: `neutral` (2024 INSC 735), `scr` ([2024] 10 S.C.R.
108), `scc`, `air`, `other_report`, `cnr`, `case_no`, `act_no`, `lci_report`, `doi`, `kanoon_tid`, `escr_path`.
`normalized` is computed by one function in `packages/legal` (spaces, brackets, "S.C.R." vs "SCR"). An identifier
that already belongs to another work does not merge the two: it sets `maybe_same_as` for the editor (the SQLite copy
has 216 neutral citations shared by different judgments, a source error). Built in step 7; the duplicate check (step 6) runs on it.

## 7. Links (`source_links`, new)

`(from_source, from_unit, to_source null until resolved, to_text as printed, kind, printed_treatment, found_by,
confirmed_by, confirmed_at)`.

- `kind`: `cites`, `applies` (a section or Article), `amends`, `inserts`, `substitutes`, `omits`, `repeals`,
  `appeal_from`, `connected_with`, `draft_of` (Assembly draft article → Article of the Constitution).
- `found_by`: `editorial` (eSCR's "Case Law Cited" and "List of Acts", free and exact), `code` (citations found in
  the text), `ai`.
- `printed_treatment`: the editors' words ("referred to", "relied on"). It is a hint only. A case's status still
  comes from `case_treatments`, confirmed by the expert (rules.md: grey until confirmed). Built in step 19.

### As built (step 18, migration 0038)

- **Columns added:** `to_ids` (the cited work's report numbers, printed and normalized), `cited_name` (as the report
  prints it), `context` (the words around a citation found in the text, or the paragraph the report names), `to_key` /
  `to_unit` (`in/constitution/art/21` and its row), `unresolved` (why a citation is not matched: `no_ids`,
  `not_held`, `ambiguous`, `name_differs`, `no_name`) and `load_run_id`.
- **Written by** `buildLinks` (`apps/server/src/services/ingest/links.ts`), free, no model; `pnpm library links
(--all | --source <id>)`, and by the eSCR loader for each new judgment. It reads:
  - the report's lists, re-read from the stored PDF (`headLinesOf`, `readFrontMatter`): "Case Law Cited" (2023 on:
    names, every report number, the reporter's word) and "Case Law Reference" (before 2023: report number, word and
    the paragraph, which gives `from_chunk`), as `cites` / `editorial`; "List of Acts" as `applies` / `editorial`;
  - every citation in the court's paragraphs (`findCitations`, the same rules as `parseCitations`) as `cites` /
    `code`, with `from_chunk`;
  - Articles (`articleRefs`, `settleArticles`) from the headnote and keywords (`editorial`) and the paragraphs
    (`code`). Counted as the Constitution's only when the text ties it there, or it is bare and its own paragraph or,
    failing that, most of the judgment's ties for that Article point to the Constitution.
- **Matched by** `matchLinks`, over the whole library, with two keys: a report number the held judgment carries
  (directly, or through numbers printed together for one case anywhere in the map), and the report's name for the
  case, or a party named in the words around the citation. A citation found in the text never borrows the list's
  name, so a misprinted number stays unmatched. Run again after every load (`pnpm library links --match`).
- **Rebuilt in place:** a judgment's `editorial` and `code` links are replaced; the editor's confirmed or rejected
  ones stay.
- `printed_treatment` stays a hint; a case's status is step 20's (`case_treatments`, expert-confirmed).

## How each planned source fits

| Source                                | `type` / `authority`                         | Units               | Identifiers                | `use_scope` today                 | `text_origin`                               |
| ------------------------------------- | -------------------------------------------- | ------------------- | -------------------------- | --------------------------------- | ------------------------------------------- |
| India Code Acts                       | act / law                                    | sections            | act_no                     | not verified → `any` once checked | born_digital                                |
| Constitution (Leg. Dept)              | constitution / law                           | Articles, clauses   | —                          | `any`                             | born_digital                                |
| IBBI consolidated IBC + amending Acts | act, amending_act / law                      | sections + versions | act_no                     | not read: check                   | born_digital                                |
| eSCR (via AWS)                        | judgment / binding_precedent                 | paragraphs, parts   | neutral, scr, cnr, case_no | `any`, with credit                | born_digital (2018+) or official_text_layer |
| Indian Kanoon                         | judgment / by court                          | paragraphs          | kanoon_tid                 | provisional, expires              | html                                        |
| High Courts (eCourts)                 | judgment / precedent                         | paragraphs          | cnr, case_no               | `any`, with credit                | varies                                      |
| NCLT, NCLAT                           | judgment / precedent                         | paragraphs          | case_no                    | `any`, with credit                | varies                                      |
| MCA, SEBI, IBBI rules and circulars   | rule, regulation, circular / law or guidance | rules, paragraphs   | number, gazette_ref        | not verified                      | born_digital                                |
| Constituent Assembly Debates          | debate / interpretive_aid                    | speeches            | sitting date               | `testing_only` (permission)       | html or our_ocr                             |
| Law Commission reports                | law_commission_report / interpretive_aid     | report paragraphs   | lci_report                 | `testing_only` (permission)       | born_digital or our_ocr                     |
| Committee reports                     | committee_report / interpretive_aid          | report paragraphs   | —                          | per publisher                     | born_digital                                |
| Papers                                | paper / opinion                              | paragraphs          | doi                        | by licence (any / non_commercial) | born_digital                                |
| English cases                         | judgment / foreign_precedent                 | paragraphs          | other_report               | needs a lawful source             | —                                           |
| Teacher notes, slides                 | teacher_note, teacher_slides / own_material  | today's units       | —                          | private                           | today's                                     |

**From the cleaned SQLite copy:** its judgment list fills `source_identifiers` checks and the eSCR completeness
check; its `part` labels (editorial / record / judgment) and previous-case trimming are the rules the eSCR adapter
reuses; its Law Commission and paper text are re-cut by the rules above before any load.

## What each later step builds

| Step | Builds from this note                                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------------ |
| 5    | The migration (columns, enum values, three tables); Zod `details` schemas; today's rows filled in                        |
| 6    | Duplicate check on `content_hash`, `source_identifiers`, parties + date                                                  |
| 7    | `normalized` identifiers and `work_key` / `unit_key` for every row                                                       |
| 8    | Rights columns filled for every copy; credit shown on slides and exports                                                 |
| 9    | `authority` rules, new claim types `history` and `opinion`, C6 and C7 updated (before any aid or paper reaches teachers) |
| 12   | `ingest_runs`: adapter, version, counts, errors, cost, time                                                              |
| 17   | Versions with in-force dates for the Companies Act, IBC (2016 and 2026), LLP Act, Constitution                           |
| 18   | Debates, Law Commission and committee reports as their own types                                                         |
| 19   | `source_links` from eSCR front matter and the text (built at plan step 18); expert confirmation into `case_treatments`   |

## Owner's decisions (2026-12-29)

1. **NYAAI is not used commercially**, so `non_commercial` papers may be shown.
2. **`testing_only` material is shown to the teacher with a "permission pending" label** (recommended instead: the
   library editor only, since a label does not grant permission; the owner chose the label). Debates and reports
   still reach teachers only after step 9.

## As built (step 5, migrations 0024–0025)

- `text_origin` lives on the work (the copy in use) and on each copy, not on units: a unit would go stale when an
  official copy replaces the text, and search already joins the work.
- `details` keys are camelCase (JSON convention), e.g. `{"asOn": "2026-09-10"}`; the Zod schemas are in
  `packages/shared/src/library-format.ts` (`sourceDetails(type)`).
- Triggers fill `authority`, `use_scope`, `text_origin`, a judgment's `dated_on` / `date_kind` and a judgment unit's
  `part` when a writer leaves them out, and follow the fields they come from; an explicit value always wins. So every
  existing writer works unchanged. Defaults: `law_commission`, `lok_sabha` and `publisher` origins start
  `testing_only`; all others `any` until step 8 records each copy's licence.
- Today's library moved onto it: the Constitution's origin corrected to `legislative_dept` (read from the
  Legislative Department's PDF, as on 10 September 2026); 17 Acts and the Constitution `law`; 74 Supreme Court
  judgments `binding_precedent`, 3 High Court and 1 unlabelled `precedent`; 6,519 judgment units `judgment`, 40
  `editorial`; subjects from linked topics (adr, property, contract, torts) and `constitutional`.
- Fixed on the way: `source_copies` had no owner policy, so `pnpm library:copy` read none of its 77 rows and the pilot
  never received the official copies; it now copies them, with identifiers and links.

## As built (step 6, migration 0026)

The duplicate check compares every shared work, not removed or half-loaded, on six signals: the same file, the same
paragraphs (half of the shorter work, word for word), a shared citation or identifier, the same parties on the same
day, the same Act and year, and the same title and date. A pair is never merged: the live, official or older copy is
kept, and the other gets `maybe_same_as` for the editor. `duplicate_pairs` records each pair, what found it and the
editor's answer. It runs after every load and as `pnpm library duplicates`.

## As built (step 7)

`parseCitations` (`packages/legal`) reads INSC, SCR, SCC, AIR, SCALE and JT however they are printed; other series
stay as printed. `assignIdentifiers` records a work's identifiers and sets its address and its units' addresses once;
code never changes them afterwards. A Supreme Court judgment is addressed by its neutral citation, else SCR, SCC or
AIR. An Act is addressed by the year of its number and the number (`in/act/2016-4` for the Commercial Courts Act,
2015). Repeated paragraph numbers get `~2`, `~3`. High Court judgments wait for a CNR. The eSCR metadata can be wrong,
so the adapter checks it against the PDF.

## As built (step 8, migration 0027)

Terms live in one table, `library_terms`, with one row per origin or mirror. Works and copies take their licence,
credit and scope from it by trigger, the mirror's row before the origin's. A change to a row reaches every work from
that place, except a work with its own `permission_ref`. Teachers see the credit and a "permission pending" label;
`blocked` works never reach search. Downloaded decks end with a visible Sources and credits slide.

## As built (step 9, migration 0029)

C6 reads `authority`. Reports and debates support only `history` lines and quotations, and papers only `opinion`
lines. Each must name its body or author, as must a High Court, tribunal or foreign judgment, or guidance. A source
that may only be quoted supports only `quote` lines. The writer sees a "USE:" note on each such source. Debates, reports
and papers may now be loaded (step 18).
