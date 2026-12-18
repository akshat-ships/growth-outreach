import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname) } },
  test: { testTimeout: 60000, hookTimeout: 60000, fileParallelism: false },
});
