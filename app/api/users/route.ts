import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { json, parseQuery, respond } from "@/lib/http";
import { listUsersQuerySchema } from "@/lib/validation/users";
import { listUsers } from "@/services/users";

export async function GET(request: NextRequest) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    const query = parseQuery(request, listUsersQuerySchema);
    const data = await listUsers(actor, query);
    return json({ data, pagination: { limit: query.limit, offset: query.offset } });
  });
}
