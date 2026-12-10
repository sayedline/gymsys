import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

// The integration project points the app at the test services. Values come from
// the shell (CI) or .env (local). Safety checks (database name ends in _test,
// Redis database is not 0) and the "missing variables" error live in
// tests/helpers/global-setup.ts and integration-setup.ts, which run before any
// destructive step; other projects still work without the services.
const fileEnv = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL ?? "";
const testRedisUrl = process.env.TEST_REDIS_URL ?? fileEnv.TEST_REDIS_URL ?? "";

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Resolve the "@/*" alias from tsconfig.json.
    tsconfigPaths: true,
    alias: [
      {
        find: /^server-only$/,
        replacement: fileURLToPath(new URL("./tests/helpers/server-only-stub.ts", import.meta.url)),
      },
    ],
  },
  test: {
    exclude: [...configDefaults.exclude, ".next/**"],
    projects: [
      {
        // Pure logic: validation schemas, password hashing, cookie options.
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["**/*.test.ts"],
          exclude: [...configDefaults.exclude, ".next/**", "tests/integration/**"],
        },
      },
      {
        // React components rendered with Testing Library.
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: ["**/*.test.tsx"],
          setupFiles: ["./vitest.setup.ts"],
        },
      },
      {
        // Route Handlers and services against real PostgreSQL and Redis.
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: ["./tests/helpers/global-setup.ts"],
          setupFiles: ["./tests/helpers/integration-setup.ts"],
          // One shared database: run files one at a time.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 30_000,
          env: {
            NODE_ENV: "test",
            DATABASE_URL: testDatabaseUrl,
            REDIS_URL: testRedisUrl,
            SESSION_TTL_SECONDS: "3600",
            TRUST_PROXY: "false",
          },
        },
      },
    ],
  },
});
