-- 0024: new values for the library's standard format (docs/library-format.md, step 5 of the library plan).
-- Kept apart from 0025 because Postgres cannot use an enum value in the transaction that adds it.

-- Kinds of work the library will hold beyond Acts, judgments and teacher material.
alter type source_type add value if not exists 'regulation';
alter type source_type add value if not exists 'circular';
alter type source_type add value if not exists 'amending_act';
alter type source_type add value if not exists 'debate';
alter type source_type add value if not exists 'law_commission_report';
alter type source_type add value if not exists 'committee_report';
alter type source_type add value if not exists 'paper';

-- The official place a work comes from. A mirror (the AWS copies of eSCR and eCourts) is not an origin: it is
-- recorded on the copy as `via`.
alter type source_origin add value if not exists 'escr';
alter type source_origin add value if not exists 'ecourts';
alter type source_origin add value if not exists 'nclt';
alter type source_origin add value if not exists 'nclat';
alter type source_origin add value if not exists 'ibbi';
alter type source_origin add value if not exists 'mca';
alter type source_origin add value if not exists 'sebi';
alter type source_origin add value if not exists 'legislative_dept';
alter type source_origin add value if not exists 'lok_sabha';
alter type source_origin add value if not exists 'law_commission';
alter type source_origin add value if not exists 'publisher';

-- A version enacted but not yet brought into force (parts of the IBC (Amendment) Act, 2026), and one omitted.
alter type law_status add value if not exists 'not_yet_in_force';
alter type law_status add value if not exists 'omitted';
