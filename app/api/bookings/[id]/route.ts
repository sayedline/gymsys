import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { assertSameOrigin, json, parseWith, respond } from "@/lib/http";
import { idParamsSchema } from "@/lib/validation/common";
import { cancelBooking, getBooking } from "@/services/bookings";

export async function GET(request: NextRequest, context: RouteContext<"/api/bookings/[id]">) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    const { id } = parseWith(idParamsSchema, await context.params);
    return json({ data: await getBooking(actor, id) });
  });
}

/** Cancels the booking (soft delete: the row is kept for history). */
export async function DELETE(request: NextRequest, context: RouteContext<"/api/bookings/[id]">) {
  return respond(async () => {
    assertSameOrigin(request);
    const actor = await requireAuthFromRequest(request);
    const { id } = parseWith(idParamsSchema, await context.params);
    return json({ data: await cancelBooking(actor, id) });
  });
}
