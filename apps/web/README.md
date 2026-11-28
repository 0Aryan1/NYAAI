# @nyaai/web

The React app teachers and the library team use: Home (prepare a lecture), Build, the Studio, Courses, Notes, Explore, Research, Your data, and the library screens (review, gaps, mappings, topics, reports). React 19, React Router (data mode), TanStack Query, Tailwind v4, Vite.

## Folders

```
src/app/              router, the signed-in frame, the query client, the route error page
src/features/<area>/  each area's screens (`*Page.tsx`), components, logic modules and hooks
src/shared/api/       http.ts (the one fetch: CSRF, errors, no-connection), one module per area, client.ts
src/shared/hooks/     hooks used by several areas (live events, online, sign-out)
src/shared/lib/       pure helpers (dates in India time, error text, labels, files, highlight)
src/shared/ui/        reusable components (Button, Dialog, ConfirmInline, RadioCards, PageHeader, …)
e2e/                  the browser journeys (Playwright)
```

## How it is put together

- **Server state** is TanStack Query; keys come from `queryKeys` in `shared/api/client.ts`. **Screen state** is `useState`. There is no global store.
- **A screen lays things out.** Its rules live in a pure module beside it (`prepare.ts`, `review.ts`, `evidence.ts`, `plan.ts`) with tests; flows that call the API are hooks (`usePrepareLecture`, `useDeckDownload`, `useSlideEditor`).
- **Every failure is shown:** an action's error with `ErrorText`, a load's with `LoadError` (with a retry), a page's with the route error page inside the frame, so the menu stays.
- **Words she reads** are plain English for a law teacher; codes become words in one place (`shared/lib/labels.ts`).

## Run and test

```sh
pnpm dev                                   # from the root (Vite proxies /api to the API on :4000)
pnpm --filter @nyaai/web test              # component and logic tests (Vitest, Testing Library)
pnpm --filter @nyaai/web e2e               # 5 journeys with accessibility scans; needs pnpm db:up
```

The journeys start their own API and web server with a scripted fake AI (`E2E_FAKE_AI`): real library, no cost, no network.
