import type { NextRequest } from "next/server";
import { assertSameOrigin, clientIp, json, parseJsonBody, respond } from "@/lib/http";
import { registerSchema } from "@/lib/validation/auth";
import { register } from "@/services/auth";

/** Public self-registration. Creates a MEMBER; role and status cannot be supplied. */
export async function POST(request: NextRequest) {
  return respond(async () => {
    assertSameOrigin(request);
    const input = await parseJsonBody(request, registerSchema);
    const user = await register(input, { ip: clientIp(request) });
    return json({ data: user }, { status: 201 });
  });
}
