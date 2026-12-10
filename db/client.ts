import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Survive Next.js dev hot reloads without leaking connection pools.
const globalForDb = globalThis as unknown as { __gymsysPool?: Pool; __gymsysDb?: Db };

export function getDb(): Db {
  if (!globalForDb.__gymsysDb) {
    const pool = new Pool({ connectionString: env().DATABASE_URL, max: 10 });
    pool.on("error", (error) => {
      console.error("[db] idle client error", { name: error.name });
    });
    globalForDb.__gymsysPool = pool;
    globalForDb.__gymsysDb = drizzle(pool, { schema });
  }
  return globalForDb.__gymsysDb;
}

export async function closeDb(): Promise<void> {
  const pool = globalForDb.__gymsysPool;
  globalForDb.__gymsysPool = undefined;
  globalForDb.__gymsysDb = undefined;
  await pool?.end();
}
