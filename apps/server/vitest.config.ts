/**
 * Test settings. The integration tests run on the real Postgres and Redis, with fakes for Claude and Voyage; on a busy
 * machine (every package's tests at once, plus Docker and an editor) a test that takes 1 s alone can pass 5 s, so the
 * limits are generous. A test that is really stuck still fails.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { testTimeout: 20_000, hookTimeout: 30_000 },
});
