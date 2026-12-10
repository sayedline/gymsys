import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { assertSameOrigin, json, parseJsonBody, parseWith, respond } from "@/lib/http";
import { idParamsSchema } from "@/lib/validation/common";
import { adminUpdateUserSchema } from "@/lib/validation/users";
import { adminUpdateUser, getUserById } from "@/services/users";

export async function GET(request: NextRequest, context: RouteContext<"/api/users/[id]">) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    const { id } = parseWith(idParamsSchema, await context.params);
    return json({ data: await getUserById(actor, id) });
  });
}

/** ADMIN only: change another user's role or status. Revokes that user's sessions. */
export async function PATCH(request: NextRequest, context: RouteContext<"/api/users/[id]">) {
  return respond(async () => {
    assertSameOrigin(request);
    const actor = await requireAuthFromRequest(request);
    const { id } = parseWith(idParamsSchema, await context.params);
    const input = await parseJsonBody(request, adminUpdateUserSchema);
    return json({ data: await adminUpdateUser(actor, id, input) });
  });
}
