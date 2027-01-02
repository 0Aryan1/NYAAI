# Tasks

Main goal: **finish the week-1 pilot**, meaning every BRD Must requirement works on MVP hosting. Build order follows [LLD §16.4](specs/LLD.md) and [HLD §14](specs/HLD.md). Tick items here as they are done.

## Day 0: Monorepo, CI, Docker, config, tokens (done when `pnpm dev` runs web + API + worker)

- [x] Docs: specs saved, working docs, CLAUDE.md, memory
- [x] git init, pnpm via corepack, workspace, turbo, tsconfig base, eslint (one-door rule), prettier
- [x] `.env.example` (LLD §15.4) + `.gitignore`
- [x] `infra/docker-compose.yml`: pgvector pg17 + DB roles, redis, SeaweedFS S3 + bucket
- [x] `packages/shared` (ApiError), `packages/db` (drizzle config, `0000_extensions.sql`), `packages/ui` (tokens, fonts)
- [x] `packages/prompts`, `packages/legal`, `packages/checker-rules` shells with tests; `eval/` README
- [x] `apps/server`: config schema, API (`/api/v1/health`), worker (`ops.ping`), Dockerfile
- [x] `apps/web`: Vite + React 19 + Tailwind v4 + router + Query, token-themed placeholder pages
- [x] CI workflow (lint, typecheck, test)
- [x] Verified: install, lint, typecheck, test, compose healthy, `pnpm dev` health OK

## Day 1: Schema + RLS, sign-in, ingestion 1–3, statute splitter

- [x] `0001_init.sql`: all 41 tables, enums, indexes, RLS policies, `global_college()`, `auth_find_user()` (+ `auth_accept_invite()`), dev seed
- [x] Tenant middleware (`req.db`, SET LOCAL per transaction) + RLS tests (9: pooled connection, A vs B, worker, editor, library, role/budget guards)
- [x] Sign-in: dev stub login + **Google sign-in verified live** with a test client (Gmail, `GOOGLE_SKIP_HD_CHECK` in development); session JWT, CSRF, rate limits. CNLU's own Workspace client still needed for the pilot
- [x] Ingestion stages 1–4: fetch, extract (PDF/HTML/text), clean, split; `ingest` queue + worker + `pnpm ingest:source` CLI
- [x] Statute splitter with tests (ICA ss. 25, 32, 56; Art. 19; provisos, explanations, footnotes, orphan check)
- [x] Web: login (dev accounts), setup wizard (consent + 5 steps; 3 are placeholders), app shell, Home with empty chips and gated Prepare
- [x] Done when: a loaded Act appears as section chunks: **official ICA PDF from indiacode.gov.in → 268 units (ss. 1–266 + 19A, 178A; 76 repealed), chapters and pages right**
- [x] RLS tests green (also in CI with Postgres + Redis service containers)
- [x] Statute fixtures checked word for word against the official ICA text (ss. 25, 32, 56 now identical)
- [x] Current Constitution loaded (Legislative Department, as on 10 Sep 2026): 503 Articles + 48 clause-level children, Parts and Chapters labelled; Art. 18–20 fixtures checked word for word

## Day 2: Judgments, metadata, embeddings, search

- [x] Judgment splitter, opinion boundaries, paragraph roles (rules first, then Haiku); Kanoon adapter; court list. Tested on Satyabrata Ghose, Kharak Singh (dissent), Energy Watchdog
- [x] Ingestion stages 5–7: label (Haiku `labeller.roles`), embed (Voyage), gate (official → live + sample item; Kanoon → provisional); `pnpm library finish|kanoon`
- [x] LLM gateway (light/heavy tiers, structured output, escalation, never downgrade, usage costs); Voyage and Kanoon services
- [x] Search service: exact refs, concepts, vector + FTS with filters, RRF, rerank, outcomes, parent expansion, trace (integration-tested with a fake Voyage)
- [x] API: `/suggest`, `/topics/resolve`, `/events/stream` (SSE with replay), `/library/search`
- [x] Web: topic box suggestions (combobox), ambiguity dialog, Build screen over SSE
- [x] Draft retrieval set (15 + 2 red-team, `eval/sets/retrieval.draft.json`) and `pnpm eval:retrieval`; draft concept list (`pnpm db:seed:concepts`)
- [x] Indexed ICA (268) and the Constitution (548 embedded); loaded 5 frustration cases from Kanoon (provisional); linked the draft concepts
- [x] Done when: **retrieval hit@8 15/15 with rerank (11/15 without), red team 2/2 — PASS** on the draft set (`eval_runs`, 2026-11-20). Day 2 total AI/search cost ≈ US$0.16
- [ ] Draft test set and concept list reviewed by a law expert

## Added 2026-11-20: library gaps + trusted-source lookup (not in LLD; see memory.md)

- [x] `0004_library_gaps.sql`: `library_gaps`, `library_gap_askers` (who asked, hidden), `record_library_gap()`, review kind `library_gap`
- [x] Gap logic in `packages/legal/src/gaps.ts` (Act/case/topic, exact-match Act pick, case-title check, allowlist); more Act aliases
- [x] India Code client (`services/india-code`), web-leads client (`services/web-search`, Perplexity, allowlist only), lookup + `searchWithLookup` (`services/lookup`)
- [x] `ingest.lookup` job; editor API `GET /library/gaps`, `PATCH /library/gaps/:id`, `POST /library/gaps/:id/lookup`; `pnpm library gaps|lookup`
- [x] Tests: 17 unit (legal), 3 client, 5 integration (counting, RLS, no auto-load on ambiguity, Kanoon load → answered, HTTP)
- [x] Live: "Sale of Goods Act" question → India Code → 67 sections (provisional) → answered; "Mohori Bibee" → not on Kanoon → 2 official links for the editor
- [ ] Day 3: the lecture build retrieves with `searchWithLookup` (lookup inline, within the build's time budget)
- [x] Day 5: Explore uses `searchWithLookup` with `lookup = null` (gap recorded); editor queue screen shows gaps (attempts, links, close/re-run) (2026-11-26). Still open: confirming auto-loaded India Code Acts on a screen
- [x] Day 6: "delete my data" — her asker links are deleted; her gap questions stay as library questions, unattributed (decided 2026-11-25)

## Day 3: Planner, writer, checks, coverage

- [x] LLM gateway: tiers, structured output, cost logging (Day 2); budget gate in Prepare and the build; per-lecture cost tagging
- [x] planner.lecture, writer.part, writer.repair, checker.support, checker.second (`packages/prompts`)
- [x] checker-rules C1–C8, risk, decision table, coverage matching (20 tests incl. planted errors); C9/C10 orchestration; must-cover list in `packages/legal`
- [x] `0005_build.sql`; build job (plan → parts in parallel → checks → one repair → save → coverage), resumable; Prepare, lecture, slides, source, coverage, leave-out, retry endpoints
- [x] Web: Prepare → Build (outline, retry, auto-open) → Studio (outline, slide canvas, ClaimLine, flag popover, Source drawer with highlighted words, coverage panel, N/[ ] keys)
- [x] Integration test with a fake Claude: every planted error caught, repaired or flagged; resume; RLS
- [ ] Prompt caching: the gateway caches blocks ≥ 16K chars only; check cache reads on repair and C10 once real lectures run (target ≥ 60%)
- [x] Done when: one full lecture builds with flags and coverage — **"Frustration of contract" (50 min): 7 parts, 35 slides, 46 yellow, 35 grey, coverage 50%, US$1.05** (2026-11-21, resumed after the credit top-up)
- [x] Cost and false-flag fixes: shared writer/repair cache prefix, 512-token breakpoints, 6 sources per part, `looksLegal` narrowed, `checker.support` v2, writer v2 (lecture-style slides)
- [x] Studio slide view (footnotes, layouts, "Show checks"); library editor review screen `/library` + migration 0006 (pulled forward from Day 5)
- [ ] Bring a lecture to ≤ 5 yellow and ≤ US$0.59 — measure on the second real build; most remaining yellow needs the expert's "Labels checked"
- [x] Syllabus upload (COURSE-2, DATA-3, 2026-11-25): "Upload your syllabus" on Courses (Word, PDF or text; read by code, not kept; one lecture per unit or per topic; she edits the list); "Find the sources for every lecture now" runs `ingest.syllabus` (library search, then India Code / Indian Kanoon for gaps; no AI model); the course plan shows "Sources ready / Few sources / None found yet" per lecture

## Added 2026-11-21: pilot library for ADR and Property Law (quality first; see memory.md)

- [x] Course packs `packages/db/seeds/packs/{adr,property}.json` + `pnpm library pack` (Acts from India Code, cases from Kanoon by party-word title match)
- [x] 14 Acts loaded and complete (A&C 1996, CPC, Mediation 2023, LSA, Family Courts, Gram Nyayalayas, Commercial Courts, Lokpal, IR Code 2020, TPA, Easements, Trusts, RFCTLARR 2013, Registration): no missing section numbers
- [x] Splitter fixes found by auditing them (contents, footnotes, wrapped headings, chapters, State amendments, Objects and Reasons, letter-spacing) + 9 new tests; `pnpm library reload` updates in place (ids kept)
- [x] Draft concept list for both courses (52 concepts, 105 key sections; `pnpm --filter @nyaai/db seed concepts-pilot`); search matches concept aliases inside a question
- [x] Draft retrieval set `eval/sets/retrieval.adr-property.draft.json` (60 questions + 1 red team)
- [x] Leading cases loaded: Property 22/25, ADR 31/34 (6 not on Kanoon's API, listed in memory.md for the editor)
- [x] Judgment splitter fixes (`<pre>` judgments, numbering skips/restarts, quoted provisions, size cap) + `pnpm library resplit`
- [x] Retrieval on the new set: hit@8 60/60 (55 at rank 1), red team 1/1
- [x] Official judgments first (BRD DATA-7, HLD D25; 2026-11-22): Supreme Court Reports loader (`services/escr`, e-SCR mirror), PDF judgment reader (`pdfToJudgment`), in-place replacement with ids and labels kept, `source_copies` + `sources.scanned` (migration 0007), `pnpm library official`, packs try the official report first, `resplit` also re-reads stored PDFs
- [x] Re-loaded the library from the official report: 16 typeset judgments now official and permanent; 39 scanned official copies attached beside the cleaner Kanoon text (with citations and agreement); 4 not in the official report
- [x] The 6 missing pack cases loaded (TRF, In Re: Interplay, Kinnari Mullick, Shanti Prasad Devi from the official report; Rambaran Prosad and Rajes Kanta Roy found under their official spellings)
- [x] Editor uploads a judgment PDF (new case or a better copy): `POST /library/uploads/judgment`, `ingest.judgment` job, "Add a judgment" on `/library`; the review screen shows where each text came from and every copy held
- [ ] Editor: approve the 3 scanned official judgments (TRF, Kinnari Mullick, Shanti Prasad Devi) after checking quotes against the PDF; find clean copies (sci.gov.in) for scanned leading cases worth replacing
- [ ] Not in the official report mirror: Naihati Jute Mills (1967), M.H. Hoskot (1978), Justiniano Antao (2004), "M.D., Army Welfare Housing" (2003, bad Kanoon title): editor checks or uploads
- [ ] High Court judgments from official sites (eCourts judgments portal): not built; upload covers them for now
- [ ] Retrieval items that expect specific judgment paragraphs (needs the expert's choice of passages)
- [ ] Expert review: pack case lists, concept list, retrieval set; "Labels checked" on the leading cases

## Added 2026-11-22: A2 course series (pulled forward from Day 4; see memory.md)

- [x] Course memory, recap and bridge (COURSE-4, COURSE-5, HLD F8.2–F8.3): pure logic in `packages/legal/src/course.ts` (memory for a lecture, series checks, terms kept only if on the slides) + 9 tests
- [x] `learn.summary` prompt and `learn` queue/worker; mark taught and undo (`POST/DELETE /lectures/:id/taught`, COURSE-7)
- [x] Build reads course memory: planner v2 (recap first only when something was taught, bridge last to the next lecture), recap/bridge written even when the library has nothing; writer v3 sees the whole outline (flow between parts) and the course memory as data
- [x] Courses API: `GET/POST /courses`, `GET/PATCH/DELETE /courses/:id`, `PATCH /courses/:id/units` (add, rename, delete, reorder, prerequisites, skip), `GET /courses/:id/series-checks` (COURSE-1, -3, -6); Prepare warns on untaught prerequisites (HOME-10)
- [x] Web: Courses list (new course from a pasted list), course plan (status, taught date, memory, suggestions, reorder, rename, delete, skip, builds-on), Prepare from the plan, "Mark taught" in the Studio
- [x] Integration test with a fake Claude (6): plan → lecture 1 → taught → memory → lecture 2 with a recap; prerequisite warning; series checks; undo
- [x] Measured on two real lectures in a row (ADR: Seat of arbitration → Setting aside): recap and bridge work; fixed topic matching, bare section refs, unsourced legal lines, meeting-sense "held" (see memory.md)
- [ ] Lecture cost: L01 US$0.67, L02 US$0.87 (8 parts) against the US$0.59 target; writer.part is ~85% of it
- [ ] Repair sometimes empties a slide (L01 "BGS SGS Soma v. NHPC" slide kept one question): refill or merge thin slides
- [ ] Before the VC demo: expert confirms case status and "Labels checked" for the demo topics' cases (grey on every case line until then)
- [x] Setup step 6 (courses): the Courses screen's form (syllabus upload or pasted list) inside setup; add several or none; J3 adds one (2026-11-27)
- [x] "May need update" (F8.6, 2026-11-27, migration 0020): editing a taught lecture marks the later lectures of the course prepared after it was taught (they read its course memory); a banner in the Studio names the changed lecture, "It's still right" clears it, a rebuild clears it; a pill on the course plan

## Added 2026-11-22: expert screens, editing, download, UI cleanup (in the suggested order)

- [x] Expert confirms case status (LIB-2, D28): migration 0008, `POST /library/judgments/:id/status`, "Is it still good law?" panel; the Studio reads case status live
- [x] UI cleanup: shell (working screens only, account menu), Studio (header, status bar, 16:9 slide, notes, Source/Coverage tabs), library (to-do filter, plain status line, folded citations), course plan (row menu)
- [x] Slide editing (STUDIO-2, -4, -6, -7): edit, remove, add a line or note, your example (+ example bank), mark verified, undo/restore with sources; code checks at once, `check.lines` job for C9/C10; migration 0009
- [x] PowerPoint download (PPT-1 to PPT-4): base design, footnotes, notes with sources and flags, hidden "Points to verify" slide, "(cont.)" splitting, Download dialog with "I have seen them" or "Remove unverified lines"
- [x] Coverage re-run after every edit, verify, example, restore and "Remove unverified lines"; a removal that uncovers an item stops the download with 409 COVERAGE_CHANGED and the dialog lists it with Add and Leave out (2026-11-27)
- [ ] An edited line with no source: search the lecture's sources and the library for a match (LLD §8.6)
- [ ] Her own template (ACC-6) with `pptx-automizer` once CNLU's templates arrive
- [ ] "Rewrite this part" (needs credits), coach, wrong-fact report button (ADM-2)
- [ ] Expert: confirm the status of the demo topics' cases (about 25) in the new panel

## Added 2026-11-24: research stage before writing (gap fill)

- [x] Library review: fixed list order and the open judgment stays selected after a save; Coverage tab shows the Act's own words for a missing item
- [x] Research stage in the build: every part searched at once, notes merged and de-duplicated, key sections and leading cases added, AI gap check (`research.gaps`, Sonnet, up to 2 rounds, library only), notes saved on the lecture (migration 0010); writers get MUST COVER and "taught in full in another part"; writer v6
- [ ] Try the research stage on a real lecture (needs credits) and compare coverage and yellow counts with L02
- [x] Source standing: sources ordered by relevance, then authority (court, bench, official copy, the court's own reasoning, expert status); relevance saved on each citation (migration 0011); "Why this source" in the Source tab
- [ ] Library: check the bench size of the 5 judgments stored as 1, 4 or 6 judges (e.g. BALCO is stored as 4; it was a 5-judge Constitution Bench); bench size comes from automatic reading of the judges' names
- [x] Coverage tab and Studio header: "X of Y covered" instead of a bare % (2026-11-27)
- [x] Coverage note "Add this for me" (2026-11-27): the Act's own words in quotation marks on the slide that cites its section, the section as its source, code checks C1–C8; a word-for-word quote needs no AI reading (C9/C10 recorded as passed); not offered for leading cases
- [x] One case, one source (migration 0012): an official copy that replaces a Kanoon text keeps the Kanoon copy on record; before a Kanoon download the lookup checks every held link, then the case (parties, decision date, court); a "maybe" is loaded and the editor asks "same case?" on the review screen (approval waits for the answer); `pnpm library relink` restored the Kanoon link of 15 official copies (from storage, nothing fetched)
- [x] Teacher's own notes, Option A (migration 0013): "My notes" page and "Use your own notes" on Prepare (nothing ticked by default; a document uploaded there is ticked); Word, PDF or text read by the worker as her (`ingest.upload`), one private chunk per heading block, "Your notes: …" labels; a lecture searches only the attached notes (search filter `notes`), each attached note is always used, any other private source is dropped (`onlyAttached`); newer version replaces older; remove takes it out at once; C6: her notes support examples and facts only, never a statement of law; writer v7
- [ ] Notes: try a real build with an attached note (needs credits)
- [ ] Notes: read scanned PDFs (pictures of pages). Today they are refused with "This PDF is a scan with no text in it. Upload a Word copy or a typed PDF." Needs OCR (picture → text); OCR misreads characters (1/l, 0/O), so OCR'd notes must be labelled as machine-read and quotes checked, as for scanned judgments

## Day 4: PPT, edits, course series

- [x] PPT builder: pptxgenjs base design now (automizer with her template later), flags in notes, remove-unverified (2026-11-22)
- [x] Edit checks (C1–C8 inline; C9/C10 background `check.lines`, covered by the build integration test); ~~course memory, recap and bridge~~ (done 2026-11-22, above)
- [x] Web: save on every change, versions with undo, Download dialog, course plan (2026-11-22)
- [x] DATA-3: syllabus upload → for each planned lecture, the same gap check + lookup in the background (`ingest.syllabus`) (done 2026-11-25, see Day 3)
- [x] Done when: J1 end to end; .pptx output tests green (2026-11-25: `pnpm --filter @nyaai/web e2e`, J1 passes in a real browser and downloads the .pptx)

## Day 5: Explore, quick Research, reports queue

- [x] Wrong-fact reports (ADM-2, F12; 2026-11-26, migrations 0017–0018): "Report a wrong fact" on every Studio line (one click, optional note); copies of the line and its source words go to the editor's queue (due in 24 h); editor's Reports screen (`/library/reports`): "the source is right" or "I fixed the source text / a label / a law mapping", with a note; a fix turns every line citing that source piece yellow for its teacher; the case joins the gold set; the teacher sees the answer on her line; covered by the build integration test and a third browser journey
- [x] Library gaps screen (2026-11-26, `/library/gaps`): most-asked first; who asked and how often; what the lookup tried (India Code, Indian Kanoon); links found on official sites (Perplexity, gov.in / nic.in, each opened and checked) for the editor to open and add through Library; Look again, Close (loaded by hand / not something we hold, asked twice, with a note), Reopen; axe clean; screen tests
- [x] Gaps: "Look again" shows live progress (2026-11-28): the badge says "Looking now…" from the click until that lookup has finished (checked every 3 s; after 3 minutes it says it is still running in the background), then the line says what this run brought ("Done: 2 sources downloaded…", "Done: nothing to download, but 1 new link…", "Done: nothing new found", and any service that did not answer); a lookup already running when the page opens is followed too
- [x] Library editor queue (LIB-1): law-mapping rows (2026-11-27, `/library/mappings`, "Old → new law"): IPC→BNS, CrPC→BNSS, Evidence Act→BSA; relation, sections on each side, note, official source; impossible rows refused (e.g. "Split" with one new section); the expert signs (asked twice), Undo signature, Change (removes the signature), Remove (asked twice); C5 now also matches a signed "no direct equivalent" row by its old section, and "has no direct equivalent" is no longer mistaken for calling it equivalent
- [x] Law mapping: changing, un-signing or removing a signed row re-flags, in the background (`ops.mapping_changed`, migration 0021), every lecture line that passed C5 on it: yellow with the reason, C5 marked failed, counts updated; taking back a signature now asks twice (2026-11-27)
- [ ] Expert: enter and sign the mapping rows for the pilot's criminal-law topics (none yet; ADR and Property Law do not need them)
- [x] Explore, library only (2026-11-26): topic list by subject with search (`/explore`); topic map (EXP-1: key sections, leading cases with "link not yet confirmed" and case status, open questions from her lectures, her course units); follow-up questions (EXP-2: library search, `explore.answer` v1 light tier, every claim through the same ten checks as a lecture line via the shared `checkSourcesFor`; unsourced law flagged; "Not found in the library" and the question goes to the library team); "Turn into a lecture" (EXP-6: Prepare with topic and concept chosen); consent and budget gates; integration test (planted wrong quote caught) and browser journey J4
- [ ] Explore answers with real AI (needs credits): check answer quality and cost on 5 questions
- [x] Leading cases linked to topics (2026-11-26): `pnpm library link-cases --file <pack> [--dry]` reads each pack case's note (sections and Articles by kind and by the Acts of its unit; topic names and aliases), or the topics a person named in the pack (`"concepts"`, 8 cases); 67 links added unconfirmed; topics with leading cases 1 → 30 of 55; rerun adds nothing
- [x] Confirm screen for the library editor (2026-11-26): "Topics" (`/library/topics`): each topic's leading cases, "To confirm" / "All", Confirm (who and when kept), Undo, Not this topic (link removed), "Read it" opens the judgment; each decision asked twice ("Yes, confirm" / "Yes, remove"), "Put it back" after a removal; axe clean; integration and screen tests
- [ ] Expert: confirm the 72 leading-case links on the Topics screen (only confirmed links make a case must-cover in a lecture)
- [ ] 25 topics still have no leading case (e.g. Interim measures, Kompetenz-kompetenz, Conciliation, Trust, Charge, Forfeiture of lease): the expert names them, then they are loaded and linked
- [ ] EXP-3 What's new, EXP-5 reading list, EXP-7 topic brief / tutorial problems (Should items)
- [x] Quick Research (RES-1, RES-3, RES-4, RES-6; 2026-11-26): Research page (question, India only / comparative, judgment years); `research.run` job on the `research` queue: `research.plan` (3–5 sub-questions) → gather each (library + gap lookup) → evidence (each sub-question's best first, ≤ 8, years applied) → `research.write` from the evidence only (short answer, key points, conflicts, open questions, not found, supports/limits/conflicts per row) → every line through the ten checks (shared `checkLines`); live progress; evidence table (exact words highlighted, status no stronger than confirmed, sortable); My research; Turn into a lecture; consent and budget gates; unit, integration (planted wrong quote caught) and browser journey
- [ ] Research with real AI (needs credits): quality and cost of 5 runs; target about 2 minutes (RES-6)
- [x] Research brief as Word or PDF (RES-5, 2026-11-27): made by the server from the brief as checked; a footnote on each line to verify, grey cases "(status not verified)" in the text, the evidence with the exact words, a closing "Please verify" list; Word via `docx`, PDF via `pdfkit` (no Chrome on the server)
- [ ] Research, Should items: edit the sub-questions before a thorough run (RES-2), sources to a reading list (EXP-5)
- [ ] Done when: full gold + red-team + planted sets pass

## Day 6: Privacy, deletion, deploy

- [x] Delete and export my data (2026-11-25): "Your data" in the account menu; export = one zip (my-data.json + her note files); delete = type her email → signed out → `ops.delete_user_data` → `forget_teacher` (migration 0015) removes every row about her, her private notes and search data, her files; account kept only as an anonymous removed shell; logged in deletion_log with counts
- [x] Consent screen (setup step, lists every processor; its promise "withdraw and delete my data at any time" is now true)
- [x] Empty, error and slow states (2026-11-25): shared `Skeleton`, `ListSkeleton`, `LoadError` (plain words, "Try again", offline notice), `SlowNote` (after 8 s), `EmptyState`; used on Prepare, Build, Studio, Courses, course plan, My notes, the notes picker and the library review
- [x] Accessibility (2026-11-25): axe-core 4.10 (WCAG 2.0/2.1/2.2 A and AA) on every screen in light and dark, plus the Studio's source panel, coverage tab and Download dialog: all clean after fixes (Studio slide numbers faded twice; light-theme yellow #B45309 → #A34A07 and green #15803D → #147236, also in the .pptx)
- [x] Withdraw consent (2026-11-25): "Your consent" on Your data; withdrawn → building, notes, edit checks, class memory and syllabus source checks are refused (`CONSENT_REQUIRED`), the app sends her to the consent step (Your data stays open); agreeing again resumes everything
- [ ] Landing page (`apps/site`, LLD §13.5): public, pre-rendered, React Bits; not a BRD requirement
- [x] axe-core inside the Playwright E2E (J1, J3): every screen the journeys visit, WCAG 2.0/2.1/2.2 A and AA
- [x] E2E J1 and J3 green (2026-11-25): Playwright on the installed Chrome, own ports (API 4100, web 5174) and queue prefix `e2e`, scripted fake AI (`E2E_FAKE_AI`, refused in production) on the real library, a throwaway teacher per run removed by `forget_teacher`
- [x] Connection drops (2026-11-25): offline banner on every screen; a Studio edit that cannot reach the server is kept on the slide ("N slides not saved yet", "Try now") and saved by itself when the connection is back (or every 15 s); several offline changes to one slide go as one save; leaving with changes waiting asks first; verify, example and undo say plainly she is offline; covered in J1 (connection cut, edit, back, reload)
- [x] A refused request (429) shows one banner on every screen, "Too many requests… wait a minute (until about HH:MM)", for a minute; queries do not retry a 429 (2026-11-27) (sign-in limit 5/min is also a setting now, `SIGNIN_LIMIT_PER_MIN`)
- [ ] Pilot live (needs the domain, Google OAuth client, CNLU data-residency sign-off)
- [ ] E2E gaps: coach activity (week 2), her own template, old slides / template steps in setup are still placeholders; run the journeys in CI once CI has Postgres, Redis and S3

## Day 7: With teachers

- [ ] Teachers repeat the end-to-end video on their own topics

## Weeks 2–4 (Should items, HLD §14.1)

AWS Mumbai move · teaching coach · merge/split units · web search + What's new · nightly checks (F5) · add one-off to course (F9) · case-status suggestion job · second-check measurement · checker false-flag tuning · reading list · topic brief and tutorial problems · thorough Research · Word/PDF export · Langfuse · contract tests · k6 · ZAP · metrics dashboard.

## Launch checklist (BRD §12)

See [BRD §12](specs/BRD.md). Copy items here as they become actionable.

## Open questions (BRD §11, HLD §14.4)

- [ ] Pilot teachers and courses (about 2 courses, 8 topics)
- [ ] CNLU data-residency exception: who signs, and when
- [x] Indian Kanoon storage terms (2027-01-01: no time limit, "powered by IKanoon" logo required, non-commercial; migration 0041, `library_terms.keep_days` replaces `KANOON_CACHE_DAYS`)
- [ ] Named law experts (library editor, criminal-law reviewer, gold-set authors, weekly checker)
- [ ] Google OAuth client for the CNLU domain
- [ ] 3 ready CNLU slide templates
- [ ] Production domain

## Clean-up pass (2026-11-28; targeted, 8 batches, tests and journeys green after each)

- [x] Batch 0: tooling (React hook rules, e2e typecheck, Prettier check in lint and CI, one-time reformat)
- [x] Batch 1: config out of code (.env.example complete and guarded by a test, tunables and provider URLs in config.ts, one pricing table, timezone constant and IST helper, owner-URL loader, dead config removed)
- [x] Batch 2: server layering (no SQL in route files; 11 new or extended services), one budget / counts / consent / hash / slide-doc / queue-resolve / job-log / text helpers, one /library gate and one signed-in gate (no hand-kept list), every response schema-parsed, cursor pagination on 5 growing lists, docs/api.md, file-local exports trimmed, shared test helpers
- [x] Batch 3: server error handling (time limits that really stop the work, as settings; no row stuck after a refused queue; job logs for every job; outside-service errors → 503 "try again"; skipped optional steps warned, never hiding a timeout; event stream set-up fixed; sign-out needs CSRF; damaged syllabus PDFs answered plainly)
- [x] Batch 4: web (API client split per domain with every answer schema-checked; query keys with no accidental prefix matches; one polling rule on Gaps; sign-out clears the cache; logic out of screens into hooks and pure modules with tests; shared PageHeader, ConfirmInline (no more browser confirm boxes), Dialog, RadioCards, CaseStatusPill, HighlightedPassage, FlaggedLine; one error-text helper; dates in India time from one helper; dead code removed)
- [x] Router: add a `HydrateFallback` (the journeys now run with no console warning)
- [x] Batch 5: web error handling (a page's error shows inside the frame with the menu, says what kind of failure it was and offers Try again; first-load screen; every action and load shows its failure; upload status stops polling on error; setup cannot agree to a list that did not load; failures logged, retries only when they may help)
- [x] Batch 6: naming and folder tidy (one naming rule in `docs/conventions.md`; `query-client.ts`, `CourseListPage`, `NewCourseForm`, `CoursePlanPage`; notes widgets one per file; tests named after what they test; loose server services `events`, `factory`, `usage` in folders; `eval/README.md` matches what exists; package tsconfigs list only real folders)
- [x] Batch 7: documentation (root README with setup, commands, settings and folders; a README for each app and package; `docs/architecture.md` brought up to date with the layers, error model, state and settings rules; header comments on the 23 source files that had none)
- [ ] CI: move `actions/checkout`, `actions/setup-node` and `pnpm/action-setup` to their Node 24 majors (GitHub's Node 20 deprecation warning; check each project's current release first)
- [ ] CI: start S3 storage (SeaweedFS) so the account, notes and gaps integration tests run there too (they skip without it)
- [x] Consent list names Perplexity (CONSENT_VERSION 2026-11-28): every teacher is asked to agree once more on her next visit (2026-11-28)
- [x] Web: "load more" on the paged lists: every list pages end to end with "Show more" (2026-11-29, see Pagination below)
- [x] Search pass mark `RERANK_MIN_SCORE` 0.5 → 0.6 from the retrieval sets plus 12 off-topic questions (75/75 kept; off-topic questions now become gaps) (2026-11-29)
- [ ] Explore: a follow-up that shares no words with the topic is searched without the topic name in front (today an off-topic question finds the topic's sources and is never recorded as a gap)
- [x] Hindu Succession Act: ss. 7–14 were lost behind an unclosed quotation in a State amendment; cleaner fixed, test added, Act reloaded with all 31 sections (2026-11-29)
- [ ] Library: show an Act's missing section numbers to the editor (gap lookup result and the review screen); the loader already counts them
- [x] 5 judgments stuck in "processing" (a Look again ran with the key set but no credits, so labelling failed half-way): finished without the labeller, labels "not sure", searchable again (2026-11-29)
- [x] `pnpm library relabel (--all | --source <id>)`: asks the labeller again about "not sure" paragraphs; only labels change (status, embeddings, approvals kept); skips judgments whose labels the editor checked (2026-11-29)
- [ ] When AI credits are back: `pnpm library relabel --all` (today 1,272 "not sure" paragraphs in 67 judgments, about US$0.05), **before** the editor starts on Maneka Gandhi, Tulsiram Patel, D.S. Nakara, Kunhayammed and Kulwinder Pal Singh
- [x] Library editor screens found missing on 2026-11-29 (see memory.md), built in Batches 1–3: Acts and the Constitution to check and approve with missing sections, add an Act from India Code or a link, remove a wrong source, finish again a source left loading, add and rename topics and link their sections and cases
- [ ] Admin screen (ACC-8, Must): invite teachers and remove access; today the admin sees only Prepare and there is no admin API
- [ ] When AI credits are back: time 3–4 real builds with the research stage and set BUILD_TIMEOUT_MIN from them (today 8; builds before the research stage took 1.7–2.8 min)

## Library editor complete (2026-11-29; 4 batches, tests and journeys green after each)

- [x] Batch 1: law texts desk (`/library/law-texts`): Acts and the Constitution with missing section numbers worked out from the sections held, approve a lookup's text, mark an official one sampled, load again from the stored original (keeps a not-yet-reviewed text as it is), remove with a reason and put back (as not yet reviewed); gap cards link to what their lookup loaded
- [x] Batch 2: add a law text from India Code by name (marks Acts already held; refuses a second copy) or a pasted official link; a labeller failure (outage, no credits) no longer leaves a source in "processing" (paragraphs "not sure", relabel later); "Finish again" for a source left loading; remove and put back a wrong judgment (Removed tab, with the reason); India Code failures answer "not available right now" instead of an error
- [x] Tests: limits raised to 20 s (server and web, 2026-11-29; on a machine at load 14 on 8 cores even a Button test passed 5 s). A few integration tests (the build with fake Claude, the syllabus background check, the Kanoon topic gap) run close to the 5 s default limit and failed once each when every package ran at once on a busy machine (2026-11-29; they pass alone and on re-runs); give them a longer timeout or make them lighter. The J1 journey also stalled once at the syllabus upload in the same run and passed on the next
- [x] Batch 3: Topics opens on Coverage: every topic rated Empty / Partial / Covered (covered = a key section and a leading case an expert confirmed), weakest first, by subject, with totals and what each still needs; the editor adds a topic, renames it and its other names, links a section of a law text by its number, unlinks one, and links a judgment as a confirmed leading case; "Cases to confirm" is the earlier view
- [ ] Expert: work the Coverage list (2026-11-29: 0 of 55 topics covered, because no leading case is confirmed yet; 53 partial; Lokpal and Lokayuktas and Damages (tort) empty)
- [ ] Topics: delete a topic created by mistake (not built: a topic may be named in course plans and lectures; rename it instead)
- [x] Batch 4: library home at `/library` (LIB-1 "one queue"): one card per desk with what waits there (reports, law texts, judgments, topics, gaps, old → new law, and anything still loading), urgent first (overdue reports, missing sections, empty topics, a stuck load); judgments moved to `/library/judgments` (old `/library?judgment=` links still open the judgment); the topic rating is one shared rule (`topicRating`) for the home and the Coverage list

## Pagination end to end (2026-11-29; keyset cursors, "Show more", 3 batches)

- [x] Batch 1: foundation: keyset helper (`keysetFrom`, `keysetSql`, `keysetOf` in `apps/server/src/lib/page.ts`, tested on Postgres with ties, mixed directions and rows added between pages), `PageQuery`, migration 0022 (an index for every list order; `sources.missing_sections` stored when an Act is read, backfilled), web `usePagedList`, `ShowMore`, `mapPages`, `withQuery`, `useDebounced`
- [x] Batch 2: the library editor's lists paged end to end: judgments and law texts (tabs, words and counts on the server), gaps, reports, old → new law rows, cases to confirm (a page of topics, each whole), topic coverage (rating in SQL, weakest first, one topic fetched fresh while open); the judgment and Act pickers search the server; the library home counts in SQL without loading any list; tests walk every page at small page sizes
- [x] Batch 3: the teacher's lists paged end to end: her notes (also by state; the notes page, the Prepare picker and Prepare's waiting check share the pages, polled while one is read), My research, her courses (Courses and setup), Explore topics (her words searched on the server); a slide's versions and a lecture's reports capped at the newest 50; the offset helpers removed

## Pilot deployment (2026-11-29: AWS EC2 and S3 in Sydney, Neon, Redis Cloud, Cloudflare Pages)

- [x] Batch 1: the server's production build: an esbuild bundle (`apps/server/build.mjs`, `dist/`), API and worker as start functions with one ordered shutdown, `main.all.ts` for both in one process, `PORT` and `TRUST_PROXY` settings, a two-stage Dockerfile (checked on Arm in production mode), the journeys runnable against the build (`E2E_BUILT=1`, all 5 pass), and CI building the server and starting it until it answers health
- [x] Batch 2: sign-in by email list: any Google account on `ALLOWED_EMAILS`, `LIBRARY_EDITOR_EMAILS` or `ADMIN_EMAILS` may sign in, with its role from the lists at every sign-in (leaving a list demotes); the account is made in the pilot college by `auth_admit` (migration 0023); a college's domain still works through invites; the login page names no college; emails are lower-cased at every sign-in
- [x] Batch 3: the EC2 server (`infra/aws/`: compose with Caddy, `setup.sh`, `deploy.sh`; migrations run from the image), Cloudflare Pages with a Function forwarding `/api` behind a shared secret, polling while builds run (build page, Studio), Neon roles (`pnpm db:roles`), copying the library (`pnpm library:copy`), `docs/deploy.md`; checked locally end to end (a non-superuser Postgres standing in for Neon, the compose stack, the Function in front)
- [x] Go live (2026-12-02): https://nyaai.thejargonaut.in (custom domain since 2026-12-03; Pages address `nyaai-4t6.pages.dev`), server `54-253-190-55.sslip.io` (EC2 `t4g.small`, Sydney), Neon and Redis Cloud in Sydney, S3 `nyaai-pilot-files-iuwggy`; library copied (95 sources, 8,709 passages, 95 PDFs); sign-in checked for the editor, teacher and admin lists and an unlisted account refused
- [x] Health check fix (2026-12-28): Docker checks `/api/v1/health/live` (no database), `deploy.sh` runs the full `/api/v1/health` once at the end, so Neon can sleep (it was paused when the free compute-hours ran out; see memory.md)
- [ ] Resume the pilot: Neon upgraded or reset on 2027-01-01, then `deploy.sh` on the server; sign-in checked
- [ ] (Owner) Send each permission's exact credit wording and the letter's date: Law Commission, CLPR (Debates), IBBI, and each journal by name (permission granted to CNLU, recorded 2026-12-29; then `pnpm library terms --grant <key> --credit "…" --ref "…"`)
- [x] (Owner) Read the terms of India Code, the Legislative Department and Indian Kanoon's API, and record them (2026-12-30: migration 0035; India Code and the Legislative Department: reuse with credit, no permission needed; Kanoon: used through its paid API, its terms on keeping texts not read, so its texts stay provisional)
- [x] Find why `gaps.test.ts` failed once in seven full test runs (2026-12-29: a random tag read as the Act's year; fixed in step 9)
- [x] Find why `gaps.test.ts` ("one case, one source … a maybe is asked") failed once in about ten full test runs on 2026-12-29 (2026-12-30: it looked for its judgment on the first page of a list sorted by title; it now searches by its tag) after the step 9 fix (not reproduced in nine more runs; it calls the lookup directly, not code step 12 changed)
- [ ] After resuming: run `pnpm library:copy` again, so the pilot receives the official copies it never got (see memory.md, 2026-12-29)
- [ ] Uptime alert on `https://<API_HOST>/api/v1/health/live` (a free monitor, email on failure)
- [x] After go-live: `PROXY_SECRET` replaced (2026-12-02; Pages and Caddy); Redis Cloud's allow list and TLS need a paid plan, accepted for the pilot

## Library plan (2026-12-28: research first; 2026-12-30: Constitutional Law first, any topic, no syllabus; Company Law later; see memory.md)

Agreed order. After every step the updated plan is shown to the owner.

- [x] 0. Local setup started (`pnpm db:up`)
- [ ] 1. (Owner) Add US$5 to Anthropic (done 2026-12-29, new key in `.env`); check Voyage's free tokens and add a card (still open)
- [x] 2. Library plan recorded in memory.md (commit fd1c6ca)
- [x] 3. Stage 0: survey every planned source (`docs/library-sources.md`)
- [x] 4. Stage 0: design one standard format (`docs/library-format.md`, 2026-12-29); two open questions for the owner at its end
- [x] 5. Stage 1: build the format and move today's sources onto it (2026-12-29: migrations 0024–0025, triggers fill the new fields for every existing writer, Zod `details` schemas in `packages/shared`, `library:copy` carries copies, identifiers and links; 13 new tests)
- [x] 6. Duplicate check across all sources (2026-12-29: migration 0026 `duplicate_pairs`; six signals; runs after every load and as `pnpm library duplicates`; the editor's answer is kept; 2 real duplicates found locally; 12 new tests)
- [x] 7. Citations and identifiers in one standard form (2026-12-29: `parseCitations`, `assignIdentifiers` on every load and `pnpm library identifiers [--acts]`; Act numbers from India Code; 91 of 95 works and 7,675 units addressed; an eSCR metadata error found and corrected from the PDF; 12 new tests)
- [x] 8. Source credit and licence on every document (2026-12-29: migration 0027 `library_terms`; terms on every work and copy by trigger; credit and "permission pending" on screen and in downloads, a closing Sources and credits slide; blocked never searched; `pnpm library terms [--grant]`; 8 new tests)
- [x] 9. Trust rules per kind of source (2026-12-29: C6 by `authority`; claim types `history` and `opinion` (migration 0029); named courts, issuers, bodies and authors; quote-only licences; C7 refuses record units; writer v8 with USE notes; 5 new tests)
- [x] 10. Batch AI for library jobs (2026-12-29: Claude Message Batches in the gateway at half price; migration 0030 keeps batches and what each request covers; `pnpm library relabel --batch` and `pnpm library batches`; Voyage batches deferred while its free tokens last; 5 new tests)
- [x] 11. Better labelling; relabel the "not sure" paragraphs (2026-12-29: `pnpm library label-eval` scores the labeller against the editor's checked judgments; labeller v2 with the judgment's name and each paragraph's place, slightly safer; 1,254 paragraphs sent as one batch, answered in under 2 minutes: 440 placed, 814 still not sure, US$0.05)
- [ ] (Library editor) Re-check the paragraph labels of BGS SGS Soma JV v. NHPC (2019): marked "Labels checked" on 2026-11-29, but paragraphs 2–65 are stored as facts though much of it is the court's reasoning; untick, fix, tick again (see memory.md, 2026-12-29)
- [x] 12. Status, retry, cost and quality tracking for every load (2026-12-29: migration 0031 `ingest_run_items`; every CLI load and worker library job is a run with each item's result, works, cost and error; five failures in a row stop a run; `pnpm library runs [--run <id>] [--retry <id>]`; a quality summary per run for step 15; 7 new tests)
- [x] 13. Stage 2: the eSCR adapter (2026-12-30: migration 0032 `metadata_checks`; `pnpm library escr --year <yyyy>` reads each PDF's first page and checks its citation and date against the catalogue; a disagreement is kept for the editor and holds the judgment back until she approves it; free by default (stops before labelling and embedding); `finish --no-label`; 11 new tests)
- [x] Before 14: the free paragraph rules made safer (2026-12-30: quotations and the history of the case are never a holding; `pnpm library label-eval --rules`, free: 25 of 27 as the editor, 0 dangerous; 2 new tests)
- [x] Two keys for "the court's own holding" (2026-12-30: migration 0033 `chunks.rule_role`; the rules' holding needs the labeller to agree; the 573 holdings in unchecked judgments set to "not sure" for a second key; 2 new tests)
- [x] Ask the labeller again for the second key (2026-12-30: 1,387 paragraphs of 71 judgments in one batch, US$0.057: of the 573 old holdings, 448 got the second key (242 holding, 206 discussion) and 125 stay "not sure"; 86 of the 814 older "not sure" paragraphs placed)
- [x] 14. Load one recent year of eSCR (2026-12-30: 780 of 782 judgments of 2024 loaded, 2 already held; 750 live, 30 for the editor; 31,047 paragraphs, 17% not sure; 107 min of Voyage indexing; Claude US$1.05, Voyage from the free tokens; repeated paragraphs, a test that touched a real batch, and the gaps.test paging failure fixed)
- [ ] (Library editor) Check the 30 judgments of 2024 waiting for her: 29 where the catalogue and the PDF disagree ("Check the citation") and 1 scan; and the 5 open duplicate questions
- [x] 15. Measure cost, time, size and label quality; report in a table (2026-12-30: `docs/library-load-2024.md`; the whole collection is 43,620 judgments, and every report before 2018 is a scan; no re-sending of "not sure" paragraphs; `--parallel n`, Voyage 5× faster side by side; 2 new tests)
- [x] Fix the opinion reader for large benches (2026-12-30: not by patching the patterns seen; migration 0034, the reading is a first guess until self-checks and a second independent reading agree, or the editor checks it; `pnpm library opinions [--ask]`; free pass: 11 confirmed, 34 flagged (Electoral Bonds and Davinder Singh among them), 812 waiting for the second reading; 7 new tests)
- [x] (Owner) Run the second reading on the 812 waiting judgments (2026-12-30, owner's go-ahead: `pnpm library opinions --ask --parallel 8`, 148 s, US$0.51; 798 confirmed, 14 flagged; in all, 809 of 857 judgments confirmed and 48 flagged)
- [ ] (Library editor) Check the 48 judgments flagged "Check who wrote which opinion" (every judgment where no majority was read is among them, Electoral Bonds and Davinder Singh included)
- [ ] (Library editor) Check the labels of a sample of 2024 judgments (about 10), to measure label accuracy on new material
- [x] Watch `research.test.ts` ("the run plans, gathers, writes …"): failed once in a full run on 2026-12-30 (13 s, the first full run with the 2024 library), then passed 3 times alone and in the next full run; the error was not captured (2026-12-30: the cause was the shared dev library answering too; the test now checks only lines resting on its own sources)
- [x] 16. (Owner) Decide whether to go ahead (2026-12-30: yes, re-planned: the goal is research on any topic in Constitutional Law, so which cases matter is worked out from citations, not a syllabus or a list; loading every digital year is part of that method, so option C in effect)
- [x] Before 17: the meaning-search catalogue at half precision, fingerprints kept full (2026-12-30: migration 0036; 317 MB → 105 MB, recall measured against the exact answer as good as before; `pnpm library vector-eval`; local Postgres memory tuned; 2 new tests)
- [x] Before 17: spending limits on loads (`--max-usd`, `--max-voyage-tokens`), the opinion check as a batch (`opinions --batch`), `finish --all` newest first (2026-12-30; 4 new tests)
- [x] 17a. Download and split 2018–2023 and 2025–2026 (2026-12-30: 6,158 judgments, US$0; 2 missing on the mirror; fixes: per-request Voyage cap, control characters, stored paragraph key (migration 0037))
- [x] 17b. Index with Voyage (2026-12-30: first account 30.94M tokens, second 49.01M; all 6,164 judgments indexed, all of 2018 included; US$0)
- [x] 17c. Claude by batch (2026-12-30, owner's US$7.50: US$7.23; opinions 5,858 confirmed, 108 flagged; labels for about 160,000 paragraphs, 18% still not sure)
- [x] 17. Load every digital year of eSCR, 2018–2026 (2026-12-30: 7,021 judgments in the library, 260,092 units, 3.2 GB) (about 6,200 judgments beyond 2024; about US$12, 3–4 hours at 8 at a time): the base the citation map is built from
- [ ] (Library editor) 352 opinion checks, 284 catalogue disagreements, 88 possible duplicates, 12 scans from steps 14–17
- [x] After 17: run `pnpm library vector-eval` again (2026-12-30, 260,082 paragraphs: real questions' top 10 97.1%, top 50 94.2%; about 0.1–0.2 s a search on this Mac)
- [x] 18. Citation map: who cites whom (the reports' front matter first, then citations in the text) and which Article each judgment applies (2026-12-31, migrations 0038–0039, free: `pnpm library links --all`; 107,702 citations in 6,252 judgments (5,494 with the report's own lists), 8,435 matched to held judgments with two keys (12 of 12 correct in a sample), 91,763 cite cases not held (27,026 cited works: step 19's list, led by Bhajan Lal, Kesavananda Bharati, Indra Sawhney); Articles: 226 in 836 judgments, 14 in 757, 21 in 579; running heads now found from the page itself; 18 new tests)
- [x] Repair the 55 stored judgments the new reader changes most (owner's go-ahead 2026-12-31: runs 51300e37 and 028cca78; Claude US$0.087, within the estimate (the runs' logbook totals also count free Voyage tokens at list price); about 2.5M Voyage tokens; all 11 cut-short judgments now end where the report ends; 9 flagged "Check who wrote which opinion" for the editor; citation links rebuilt)
- [x] (Owner) The full page-header cleanup (2026-12-31): step 1 without Claude (about 18M free Voyage tokens: every judgment checked, 2,911 cleaned and re-indexed, every paragraph indexed; 22 network timeouts finished after); step 2 by batch at the owner's go-ahead (US$0.89 credit): labels 693 of 1,752 placed (US$0.072), opinion check 2,760 of 2,794 confirmed and 34 flagged for the editor (US$0.85, against US$0.65 estimated: the limit counted the estimate, so the batches cost US$0.93 in all, above the credit; the estimate and limit now count the measured over-run); citation map rebuilt
- [x] Fix the integration tests that fail against the grown library (2026-12-31): they were right to fail. As the app's role, search read all 260,000 paragraphs on every query (about 30 s for meaning, 2–11 s for words): with row-level security Postgres judged the index too costly with every filter applied, and cannot use the word index at all (its match is not "leakproof"). Meaning search now takes the 200 nearest from the index, then filters (widening to 800 and 3,200 when too few are left): 0.28 s; word search goes through `search_word_matches` (migration 0040: the index with the owner's rights, the privacy rule kept inside it and applied again outside it): 0.07 s; 3 new privacy tests. `vector-eval` takes a scope, so its test no longer grows with the library; the parallel-run test no longer depends on machine speed. All 612 tests pass, twice in a row
- [ ] (Later) Citation map gaps, measured: 3,553 citations not matched because no party is named near a bare report number (fail-safe); 858 ambiguous (two held judgments share a number: mostly the editor's possible duplicates); some "Supp" forms of SCC may still read as an ordinary volume (Bhajan Lal shows twice in the not-held list)
- [ ] 19. Follow the citations back: load the most-cited older judgments (scans: Indian Kanoon's text in use, the official scan kept beside it as a check), repeat until new loads find few new cited cases
  - [x] 19a. The list of every cited case not held (`links --missing`; duplicates joined by a shared number and agreeing name; each number's citing count kept)
  - [x] 19b. Find each on Kanoon with two keys, searches only (`links --missing --check-kanoon`, 2027-01-01: top 50 → 48 confirmed, 1 to confirm on download, 1 for the editor; ~Rs 27. Top 200 → 183 confirmed, 6 to confirm on download, 5 not found and 6 with no usable name for the editor; 204 searches, ~Rs 102)
  - [x] 19c. Load round 1 (top 200), 2027-01-02: `pnpm library cited --from <check file>`; 185 from Kanoon (the official scan kept beside) + 2 from the official scan (Kanoon held only a headnote), 2 wrong picks caught and replaced, 2 not the case for the editor; no Claude live; Kanoon ~Rs 45, Voyage ~9.9M free tokens
  - [ ] 19d. Labels and opinion checks for round 1 by batch (priced: ~US$0.70 labels + ~US$0.08 opinions); needs a Claude top-up
- [ ] 20. Overruled / followed / distinguished status of each cited case, expert-confirmed (never present overruled law as current)
- [ ] 21. The Constitution's history: each Article's wording with the dates it applied, from the Amendment Acts (Legislative Department, reuse with credit)
- [ ] 22. Constituent Assembly Debates (CLPR: permission granted, credit wording pending)
- [ ] 23. Completeness screen by Article (what the library holds on each, what is missing); test set of Constitutional Law questions with checked answers; rebuild the research engine and measure it against the test set
- [ ] 24. Stage 4: copy the library to Neon; pilot site back online (Neon resumed; paid plan likely)
- [ ] Later (owner's order: Constitutional Law first): Company Law: the Companies Act 2013 and related Acts (India Code), MCA Rules, NCLT and NCLAT, IBBI, SEBI
