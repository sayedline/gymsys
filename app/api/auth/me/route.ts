import type { NextRequest } from "next/server";
import { requireAuthFromRequest } from "@/lib/auth/guards";
import { json, respond } from "@/lib/http";
import { getMe } from "@/services/users";

export async function GET(request: NextRequest) {
  return respond(async () => {
    const actor = await requireAuthFromRequest(request);
    return json({ data: await getMe(actor) });
  });
}
