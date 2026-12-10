import "server-only";
import { createClient } from "redis";
import { env } from "@/lib/env";
import { ServiceUnavailableError } from "@/lib/errors";

function createAppClient() {
  return createClient({
    url: env().REDIS_URL,
    // Fail fast instead of queueing commands while disconnected: auth must fail closed.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 5_000,
      reconnectStrategy: (retries) => Math.min(retries * 200, 2_000),
    },
  });
}

export type RedisClient = ReturnType<typeof createAppClient>;

const globalForRedis = globalThis as unknown as { __gymsysRedis?: Promise<RedisClient> };

function connect(): Promise<RedisClient> {
  const client = createAppClient();
  client.on("error", (error: unknown) => {
    console.error("[redis] client error", { name: error instanceof Error ? error.name : "unknown" });
  });
  return client.connect().then(() => client);
}

export async function getRedis(): Promise<RedisClient> {
  if (!globalForRedis.__gymsysRedis) {
    globalForRedis.__gymsysRedis = connect().catch((error: unknown) => {
      globalForRedis.__gymsysRedis = undefined;
      throw error;
    });
  }
  return globalForRedis.__gymsysRedis;
}

/** Runs a Redis operation; any Redis failure becomes a 503 so callers fail closed. */
export async function withRedis<T>(operation: (redis: RedisClient) => Promise<T>): Promise<T> {
  try {
    return await operation(await getRedis());
  } catch (error) {
    console.error("[redis] operation failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
    throw new ServiceUnavailableError();
  }
}

export async function closeRedis(): Promise<void> {
  const pending = globalForRedis.__gymsysRedis;
  globalForRedis.__gymsysRedis = undefined;
  if (pending) {
    const client = await pending.catch(() => undefined);
    if (client?.isOpen) await client.close();
  }
}
