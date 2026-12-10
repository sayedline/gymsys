import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { assertSameOrigin, json, parseJsonBody, parseQuery, respond } from "@/lib/http";
import { createClassSchema, listClassesQuerySchema } from "@/lib/validation/classes";
import { createClass, listClasses } from "@/services/classes";

export async function GET(request: NextRequest) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    const query = parseQuery(request, listClassesQuerySchema);
    const data = await listClasses(actor, query);
    return json({ data, pagination: { limit: query.limit, offset: query.offset } });
  });
}

export async function POST(request: NextRequest) {
  return respond(async () => {
    assertSameOrigin(request);
    const actor = await requireAuthFromRequest(request);
    const input = await parseJsonBody(request, createClassSchema);
    return json({ data: await createClass(actor, input) }, { status: 201 });
  });
}
