import path from 'node:path';
import { defineConfig } from 'vitest/config';

const pkg = (name: string) => path.resolve(import.meta.dirname, name);

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@calendar-sdk\/core$/, replacement: pkg('packages/core/src/index.ts') },
      { find: /^@calendar-sdk\/core\/errors$/, replacement: pkg('packages/core/src/errors.ts') },
      {
        find: /^@calendar-sdk\/core\/pagination$/,
        replacement: pkg('packages/core/src/pagination.ts'),
      },
      {
        find: /^@calendar-sdk\/core\/transport$/,
        replacement: pkg('packages/core/src/transport.ts'),
      },
      { find: /^@calendar-sdk\/auth$/, replacement: pkg('packages/auth/src/index.ts') },
      {
        find: /^@calendar-sdk\/google$/,
        replacement: pkg('packages/providers/google/src/index.ts'),
      },
      {
        find: /^@calendar-sdk\/microsoft$/,
        replacement: pkg('packages/providers/microsoft/src/index.ts'),
      },
      {
        find: /^@calendar-sdk\/caldav$/,
        replacement: pkg('packages/providers/caldav/src/index.ts'),
      },
      { find: /^@calendar-sdk\/mock$/, replacement: pkg('packages/providers/mock/src/index.ts') },
    ],
  },
  test: {
    include: ['packages/**/tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['packages/*/src/**/*.ts', 'packages/providers/*/src/**/*.ts'],
      exclude: ['**/index.ts'],
    },
  },
});
