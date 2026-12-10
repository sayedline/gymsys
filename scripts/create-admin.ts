/**
 * Creates an ADMIN account, typically the first one. Refuses an email that already exists.
 *
 *   ADMIN_EMAIL=admin@example.com ADMIN_NAME="Gym Admin" ADMIN_PASSWORD='...' pnpm admin:create
 *
 * Values are read from the environment (and .env) so the password never appears
 * in shell history as an argument. Run with --conditions=react-server (see the
 * package.json script) so `server-only` imports resolve outside Next.js.
 */
import { existsSync } from "node:fs";
import { z } from "zod";

if (existsSync(".env")) process.loadEnvFile(".env");

const inputSchema = z.object({
  ADMIN_NAME: z.string().trim().min(1).max(120),
  ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  ADMIN_PASSWORD: z.string().min(12).max(128),
});

async function main(): Promise<void> {
  const parsed = inputSchema.safeParse(process.env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    console.error(`Missing or invalid: ${names.join(", ")} (password needs 12 to 128 characters).`);
    process.exitCode = 1;
    return;
  }
  const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = parsed.data;

  const { getDb, closeDb } = await import("@/db/client");
  const { users } = await import("@/db/schema");
  const { hashPassword } = await import("@/lib/auth/password");
  const { getPgError, PG_UNIQUE_VIOLATION } = await import("@/lib/errors");

  try {
    const [admin] = await getDb()
      .insert(users)
      .values({
        fullName: ADMIN_NAME,
        email: ADMIN_EMAIL,
        passwordHash: await hashPassword(ADMIN_PASSWORD),
        role: "ADMIN",
        status: "ACTIVE",
      })
      .returning({ id: users.id, email: users.email });
    console.log(`Created ADMIN ${admin.email} (${admin.id}).`);
  } catch (error) {
    if (getPgError(error)?.code === PG_UNIQUE_VIOLATION) {
      console.error("A user with this email already exists. Nothing was changed.");
      process.exitCode = 1;
    } else {
      console.error("Failed to create the admin user.", { pgCode: getPgError(error)?.code });
      process.exitCode = 1;
    }
  } finally {
    await closeDb();
  }
}

void main();
