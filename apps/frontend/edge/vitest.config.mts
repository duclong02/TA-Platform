import { defineConfig } from 'vitest/config';

// Edge Worker tests run in plain Node (Web Fetch API); no Cloudflare account or network needed.
// No telemetry from wrangler's local harness.
process.env.WRANGLER_SEND_METRICS = 'false';

export default defineConfig({
  test: {
    root: new URL('.', import.meta.url).pathname,
    environment: 'node',
    include: ['**/*.test.ts'],
  },
});
