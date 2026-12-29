-- 0033: two keys for "the court's own decision" (decision 2026-12-30 in docs/memory.md).
--
-- A paragraph labelled `holding` lets a lecture say "the Court held …" (check C7), so a wrong one is the dangerous
-- mistake. The wording rules (packages/legal ruleRole) are fixed patterns and cannot foresee every way a judgment is
-- written, so their "holding" is no longer enough alone: it is kept here as the rules' guess, and the paragraph
-- becomes `holding` only when the labeller, asked without seeing that guess, also calls it the court's own (holding
-- or discussion); when the two disagree it stays "not sure" ('unknown'). The other labels the rules give (facts,
-- arguments, a lower court's view) cannot make a "held" line pass, so one key is still enough for them.
--
-- rule_role: what the wording rules said when the paragraph was split (null: nothing). For paragraphs labelled
-- before this migration it is filled below only for `holding`, and then means "was `holding` before the two-key rule"
-- (the rules or the labeller alone gave it; which one was not recorded).

alter table chunks add column rule_role para_role;

-- Every `holding` in a judgment whose labels the editor has not checked gets its second key: it becomes "not sure"
-- until the labeller is asked again (`pnpm library relabel --all --batch`). Her checked judgments are hers.
update chunks c set rule_role = 'holding', para_role = 'unknown'
  from sources s
 where s.id = c.source_id and s.type = 'judgment' and not s.roles_sampled
   and c.kind <> 'headnote' and c.para_role = 'holding';
