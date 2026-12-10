import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { assertSameOrigin, json, parseJsonBody, respond } from "@/lib/http";
import { updateProfileSchema } from "@/lib/validation/users";
import { getMe, updateMe } from "@/services/users";

export async function GET(request: NextRequest) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    return json({ data: await getMe(actor) });
  });
}

export async function PATCH(request: NextRequest) {
  return respond(async () => {
    assertSameOrigin(request);
    const actor = await requireAuthFromRequest(request);
    const input = await parseJsonBody(request, updateProfileSchema);
    return json({ data: await updateMe(actor, input) });
  });
}
