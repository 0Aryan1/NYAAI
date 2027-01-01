# Library sources survey (2026-12-28)

Step 3 of the library plan (see `docs/memory.md`, 2026-12-28): every source the library plans to use, what it gives,
on what terms, and what that means for the one standard format (step 4). Facts below were read from the sources on
2026-12-28; "not verified" means the page could not be read from here and must be checked by hand in a browser.

## Summary

| Source                                       | Gives                                                                                           | Terms                                                                                                                               | Adapter today                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| eSCR, through its AWS copy                   | Reportable Supreme Court judgments 1950–2026, PDF + details                                     | eSCR: reuse with prominent credit; AWS copy: CC-BY-4.0                                                                              | One PDF at a time (`ingest/judgment-pdf.ts`)    |
| Indian Kanoon                                | Judgments of all courts, HTML                                                                   | Paid API, non-commercial use (Rs 10,000 free a month); kept permanently, "powered by IKanoon" logo required (terms read 2027-01-01) | Yes (`ingest/kanoon.ts`)                        |
| India Code                                   | Central Acts, official PDF                                                                      | Not verified (site is script-rendered)                                                                                              | Yes (`ingest/india-code.ts`), current text only |
| Editor upload                                | Any judgment PDF                                                                                | The editor's responsibility                                                                                                         | Yes (`ingest/judgment-pdf.ts`)                  |
| High Courts, through the eCourts copy on AWS | All High Court orders, PDF + details                                                            | CC-BY-4.0 (copy of eCourts)                                                                                                         | No                                              |
| NCLT, NCLAT                                  | Tribunal orders and judgments, PDF                                                              | Reproduce free, credit the source; search needs CAPTCHA (NCLT)                                                                      | No                                              |
| IBBI                                         | IBC text as dated consolidated versions, amendment Acts, rules, regulations, circulars, reports | Not read ("All Rights Reserved" footer; website policy not read)                                                                    | No                                              |
| MCA, e-Gazette                               | Companies Rules, circulars, committee reports; amendment Acts and commencement notifications    | Not verified (MCA refused, e-Gazette certificate error)                                                                             | No                                              |
| Constituent Assembly Debates                 | 12 volumes, 167 sittings, 9 Dec 1946 – 24 Jan 1950                                              | Lok Sabha copy not verified; CLPR's copy is "All Rights Reserved"                                                                   | No                                              |
| Law Commission reports                       | Reports 1–289, PDF                                                                              | "May be reproduced free of charge after taking proper permission by sending a mail to us"                                           | No                                              |
| English cases (BAILII)                       | Old House of Lords and Court of Appeal judgments                                                | Forbids bulk downloading and "storing … HTML versions of judgments"                                                                 | No                                              |
| English cases (UK Find Case Law)             | Judgments from the early 2000s on                                                               | Open Justice Licence; AI use and vector indexing need a separate free licence                                                       | No                                              |
| Research papers (NUJS Law Review checked)    | Articles, HTML + PDF                                                                            | Open access, but no Creative Commons licence found: needs permission                                                                | No                                              |

## Supreme Court: eSCR (AWS copy `s3://indian-supreme-court-judgments`, region ap-south-1, no sign-in)

- Layout: `metadata/parquet/year=YYYY/metadata.parquet`, `data/pdf/year=YYYY/english/<path>_EN.pdf`, regional PDFs in
  `data/pdf/year=YYYY/regional/`. Years 1950–2026 present.
- Counts: 782 judgments in 2024; 177 in 1955.
- Details file columns: title, petitioner, respondent, description (empty in 2024), judge (one name in 2024, the bench
  in 1955), author_judge (empty), citation (`[2024] 10 S.C.R. 108`), case_id (neutral citation `2024 INSC 735`), cnr
  (`ESCR010004822024`), decision_date (`25-09-2024`), disposal_nature (e.g. "Appeal(s) allowed", sometimes empty),
  court, available_languages, raw_html, path, nc_display, scraped_at, year.
- Modern PDFs (2024 sample) are typeset digital text (InDesign). Each opens with the Court's editorial front matter:
  SCR and neutral citation; parties; case number; date; bench with the author marked `*`; **Issue for Consideration**;
  **Headnotes** with paragraph references; **Case Law Cited** with SCR and SCC parallel citations and treatment
  words ("referred to"); **List of Acts**; **List of Keywords**; **Case Arising From** (the lower court, its case number
  and date); **Appearances for Parties**; then the judgment with numbered paragraphs, footnotes, and running page
  headers.
- Old PDFs (1955, 1985 samples) are scanned pages with a machine-read text layer: reading errors ("Chaprer",
  "atte3ted"), margin letters A–E, side notes, and the first page can carry the end of the previous judgment.
- Hindi and other translations are third-party material (Vidhi Sahitya Prakashan): English only.

## High Courts: eCourts copy (`s3://indian-high-court-judgments`)

- Details per court bench: `metadata/parquet/year=YYYY/court=<code>/bench=<bench>/metadata.parquet`.
- One bench (Patna, 2024) alone has 123,106 rows: mostly procedural orders ("DISMISS FOR NON-PROSECUTION"), not
  judgments. Columns: court_code, title (case number + parties), description, judge, pdf_link, cnr,
  date_of_registration, decision_date, disposal_nature, court, raw_html, pdf_exists (False for some rows).
- No citations. Choosing what to load needs a filter for real judgments and, later, citation counts.

## Tribunals: NCLT and NCLAT

- NCLT (nclt.gov.in): searches by filing number, case number, judge, judgment date, order date, free text; CAPTCHA on
  the forms; date search limited to 30 days; 16 benches. Copyright policy: "may be reproduced free of charge in any
  format or media without requiring specific permission", source "prominently acknowledged".
- NCLAT (nclat.nic.in): judgments and daily orders, filters by case, judge, dates, bench (New Delhi, Chennai); no
  CAPTCHA seen; per-case history; PDFs by `view_order_pdf`. Same reproduction terms as NCLT.
- No bulk download or API for either. Result pages, PDF quality and counts not verified.

## Laws and their versions

- India Code could not be read automatically (the page is built by script); whether past section wording is offered
  is not verified.
- IBBI publishes the IBC as dated consolidated versions ("The Insolvency and Bankruptcy Code, 2016 (Upto
  02.07.2026)") beside each amendment Act ("The Insolvency and Bankruptcy Code (Amendment) Act, 2026", 6 April 2026):
  versions of the whole Code, not of each section. Section history has to be built by comparing versions and reading
  the amendment Acts and commencement notifications.
- IBBI also lists rules, regulations, circulars, notifications and reports (Insolvency Law Committee reports of March
  2018, February 2020 and May 2022 found).

## Background documents and writing

- Constituent Assembly Debates: CLPR's site (constitutionofindia.net) has full transcripts by sitting date, 12
  volumes, 167 sittings; "All Rights Reserved", contact cadindia@clpr.org.in. The official Lok Sabha copy could not be
  reached from here.
- Law Commission: reports grouped by Commission (First to Twenty-second, reports up to 289); reuse needs permission by
  email; the source must be "prominently acknowledged".
- English cases: BAILII forbids bulk downloading and storing judgments; UK Find Case Law starts in the early 2000s.
  The ~20 old English cases need another lawful source or permission.
- Research papers: NUJS Law Review is open access without a Creative Commons licence; SSRN and DOAJ refused automated
  reading. Every journal needs its licence checked or permission.

## What this means for the standard format (step 4)

1. **Many identifiers per document:** SCR citation, neutral citation, SCC and other parallel citations, CNR, case
   numbers (one judgment can decide several connected appeals), Act and section numbers, report numbers.
2. **Editorial text is not the court's words:** headnotes, issues and keywords are written by the Court's editors (or a
   publisher); they must be stored apart from the judgment and never quoted as what the court held.
3. **Front matter is ready-made data:** cases cited (with treatment), Acts applied, the lower court and its case number,
   bench and author. It seeds the citation map and case history without AI.
4. **Text quality varies:** typeset, scanned with machine-read text, HTML. Each needs its own cleaning, and machine-read
   text needs looser quote matching and a visible mark.
5. **Terms vary by source:** credit wording, licence, whether permission is needed and whether it was granted, and
   whether the original may be stored at all (BAILII: no).
6. **Authority varies:** binding judgment, High Court, tribunal, foreign (persuasive), legislative history, law-reform
   report, committee report, scholarly opinion.
7. **Versions:** laws arrive as whole consolidated versions plus amendment Acts; the format needs each section's
   wording with the dates it applied and the Act that changed it.
8. **Decision kind:** final judgment, interim or daily order, reference answered. High Courts and tribunals publish
   mostly procedural orders, which should not enter the research library by default.
9. **Still to check by hand (a browser):** India Code's version history, e-Gazette, MCA, the Lok Sabha copy of the
   Debates, the Law Commission report pages, BAILII's old case pages, SSRN and DOAJ terms.
