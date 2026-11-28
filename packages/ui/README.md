# @nyaai/ui

The design tokens the web app is styled with: colours for the light and dark themes (including the yellow, grey and coverage flags), type and spacing (`tokens.css`, `fonts.css`, and `TOKENS` in `tokens.ts`).

`tokens.test.ts` checks every text-on-background pair the app uses for WCAG contrast (`CONTRAST_PAIRS`, `contrastRatio`), in both themes: a colour change that makes text hard to read fails the tests.

The components themselves live in `apps/web/src/shared/ui`.
