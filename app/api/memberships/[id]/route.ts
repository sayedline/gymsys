import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { assertSameOrigin, json, parseJsonBody, parseWith, respond } from "@/lib/http";
import { idParamsSchema } from "@/lib/validation/common";
import { updateMembershipSchema } from "@/lib/validation/memberships";
import { getMembership, updateMembership } from "@/services/memberships";

export async function GET(request: NextRequest, context: RouteContext<"/api/memberships/[id]">) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    const { id } = parseWith(idParamsSchema, await context.params);
    return json({ data: await getMembership(actor, id) });
  });
}

export async function PATCH(request: NextRequest, context: RouteContext<"/api/memberships/[id]">) {
  return respond(async () => {
    assertSameOrigin(request);
    const actor = await requireAuthFromRequest(request);
    const { id } = parseWith(idParamsSchema, await context.params);
    const input = await parseJsonBody(request, updateMembershipSchema);
    return json({ data: await updateMembership(actor, id, input) });
  });
}
