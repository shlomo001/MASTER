import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    fileParallelism: false,
    env: { DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://ng:ng@localhost:5432/newgamers" },
  },
});
