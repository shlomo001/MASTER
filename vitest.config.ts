import { defineConfig } from "vitest/config";

// הבדיקות מוחקות נתונים, ולכן רצות תמיד על מסד נפרד ולא על זה של הבוט.
const testUrl = process.env.TEST_DATABASE_URL ?? "postgresql://ng:ng@localhost:5432/newgamers_test";
if (!/test/i.test(new URL(testUrl).pathname)) {
  throw new Error(`TEST_DATABASE_URL must point to a test database (got ${testUrl})`);
}

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    fileParallelism: false,
    globalSetup: ["./vitest.setup.ts"],
    env: { DATABASE_URL: testUrl },
    coverage: {
      provider: "v8",
      include: ["apps/*/src/**", "packages/*/src/**"],
      exclude: ["**/scripts/**"],
      reporter: ["text-summary"],
      // הרף הוא הרמה הנוכחית (מעוגלת למטה). מעלים אותו כשהכיסוי עולה, ולא מורידים
      thresholds: { lines: 46, statements: 46, functions: 71, branches: 79 },
    },
  },
});
