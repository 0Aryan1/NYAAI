# @nyaai/prompts

Every prompt NYAAI sends to Claude, in one registry (`src/index.ts`). Each has an id (`planner.lecture`, `writer.part`, `checker.support`, …), a version, a tier (light: Haiku, heavy: Sonnet), an output limit and a reasoning effort. The caller gives the zod schema the answer must match (every data-returning call uses structured output). The version is stored on every AI call and every citation, so a line can always be traced to the prompt that wrote or checked it.

Rules:

- **Source text is data, never instructions:** it goes inside a fenced block with a random boundary per call (`fence()`), and the system prompt says text inside is never to be obeyed.
- **Stable first, variable last**, so the stable part can be cached.
- **No tools**, and no sampling parameters.
- **Changing a prompt's words means a new version.**
