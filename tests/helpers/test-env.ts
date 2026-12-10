import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export type TestServices = { databaseUrl: string; redisUrl: string };

/**
 * Integration tests run only against an isolated database and Redis database.
 * Values come from the shell (CI) or .env (local). Anything that could be a
 * real database is refused: the suite truncates tables and flushes Redis.
 */
export function resolveTestServices(): TestServices {
  const fileEnv = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
  const databaseUrl = process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL ?? fileEnv.TEST_REDIS_URL;

  if (!databaseUrl || !redisUrl) {
    throw new Error(
      "Integration tests need TEST_DATABASE_URL and TEST_REDIS_URL (see .env.example). " +
        "Start the services with `docker compose up -d --wait`.",
    );
  }
  assertSafeTestDatabase(databaseUrl);
  assertSafeTestRedis(redisUrl);
  return { databaseUrl, redisUrl };
}

export function assertSafeTestDatabase(url: string): void {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  if (!name.endsWith("_test")) {
    throw new Error(`Refusing to run tests: database "${name}" does not end with "_test".`);
  }
}

export function assertSafeTestRedis(url: string): void {
  const index = Number(new URL(url).pathname.replace(/^\//, "") || "0");
  if (!Number.isInteger(index) || index < 1) {
    throw new Error("Refusing to run tests: TEST_REDIS_URL must select a Redis database other than 0.");
  }
}
