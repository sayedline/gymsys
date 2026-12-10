import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { resolveTestServices } from "./test-env";

/** Applies the committed migrations to the test database: proves they run cleanly. */
export default async function setup(): Promise<void> {
  const { databaseUrl } = resolveTestServices();
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  } finally {
    await pool.end();
  }
}
