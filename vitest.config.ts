import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

// Pure-logic tests only (no Svelte/SvelteKit needed), so this config
// deliberately avoids the sveltekit() plugin. UI-component tests added later
// will get their own setup.
export default defineConfig({
  resolve: {
    alias: {
      '#lib': resolve(__dirname, 'src/lib')
    }
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts']
  }
});
