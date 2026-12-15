import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.integration.test.ts'],
    // First run downloads the mongod binary: allow plenty of time.
    hookTimeout: 600_000,
    testTimeout: 60_000,
    fileParallelism: false,
  },
});