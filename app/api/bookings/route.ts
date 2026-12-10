import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { assertSameOrigin, json, parseJsonBody, parseQuery, respond } from "@/lib/http";
import {
  adminCreateBookingSchema,
  listBookingsQuerySchema,
  memberCreateBookingSchema,
} from "@/lib/validation/bookings";
import { createBooking, listBookings } from "@/services/bookings";

export async function GET(request: NextRequest) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    const query = parseQuery(request, listBookingsQuerySchema);
    const data = await listBookings(actor, query);
    return json({ data, pagination: { limit: query.limit, offset: query.offset } });
  });
}

export async function POST(request: NextRequest) {
  return respond(async () => {
    assertSameOrigin(request);
    const actor = await requireAuthFromRequest(request);
    // Only ADMIN may name another member; for everyone else `memberId` is an unknown field.
    const schema = actor.role === "ADMIN" ? adminCreateBookingSchema : memberCreateBookingSchema;
    const input = await parseJsonBody(request, schema);
    return json({ data: await createBooking(actor, input) }, { status: 201 });
  });
}
