import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'functions/contact/test/**/*.test.ts', 'functions/contribution-request/test/**/*.test.ts'],
  },
});
