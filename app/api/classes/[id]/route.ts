import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { assertSameOrigin, json, parseJsonBody, parseWith, respond } from "@/lib/http";
import { updateClassSchema } from "@/lib/validation/classes";
import { idParamsSchema } from "@/lib/validation/common";
import { getClass, updateClass } from "@/services/classes";

export async function GET(request: NextRequest, context: RouteContext<"/api/classes/[id]">) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    const { id } = parseWith(idParamsSchema, await context.params);
    return json({ data: await getClass(actor, id) });
  });
}

export async function PATCH(request: NextRequest, context: RouteContext<"/api/classes/[id]">) {
  return respond(async () => {
    assertSameOrigin(request);
    const actor = await requireAuthFromRequest(request);
    const { id } = parseWith(idParamsSchema, await context.params);
    const input = await parseJsonBody(request, updateClassSchema);
    return json({ data: await updateClass(actor, id, input) });
  });
}
