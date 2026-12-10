import { sql } from "drizzle-orm";
import { afterAll, beforeEach } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { closeRedis, getRedis } from "@/lib/redis";
import { assertSafeTestDatabase, assertSafeTestRedis } from "./test-env";

// Re-check right before destructive operations, in the process that runs them.
assertSafeTestDatabase(process.env.DATABASE_URL ?? "");
assertSafeTestRedis(process.env.REDIS_URL ?? "");

beforeEach(async () => {
  await getDb().execute(sql`TRUNCATE bookings, gym_classes, memberships, users RESTART IDENTITY CASCADE`);
  const redis = await getRedis();
  await redis.flushDb();
});

afterAll(async () => {
  await closeDb();
  await closeRedis();
});
