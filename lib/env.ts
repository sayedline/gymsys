import "server-only";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "Must be a postgres:// URL"),
  REDIS_URL: z.string().regex(/^rediss?:\/\//, "Must be a redis:// or rediss:// URL"),
  SESSION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(300)
    .max(60 * 60 * 24 * 30)
    .default(60 * 60 * 24 * 7),
  TRUST_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/**
 * Validated server environment. Parsed lazily so that importing a module never
 * fails at build time; the first request that needs configuration fails instead.
 * Error messages name the invalid variables, never their values.
 */
export function env(): Env {
  if (!cached) {
    const result = envSchema.safeParse(process.env);
    if (!result.success) {
      const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
      throw new Error(`Invalid environment configuration: ${names.join(", ")}`);
    }
    cached = result.data;
  }
  return cached;
}
