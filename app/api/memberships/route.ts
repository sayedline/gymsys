import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { assertSameOrigin, json, parseJsonBody, parseQuery, respond } from "@/lib/http";
import {
  createMembershipSchema,
  listMembershipsQuerySchema,
} from "@/lib/validation/memberships";
import { createMembership, listMemberships } from "@/services/memberships";

export async function GET(request: NextRequest) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    const query = parseQuery(request, listMembershipsQuerySchema);
    const data = await listMemberships(actor, query);
    return json({ data, pagination: { limit: query.limit, offset: query.offset } });
  });
}

export async function POST(request: NextRequest) {
  return respond(async () => {
    assertSameOrigin(request);
    const actor = await requireAuthFromRequest(request);
    const input = await parseJsonBody(request, createMembershipSchema);
    return json({ data: await createMembership(actor, input) }, { status: 201 });
  });
}
