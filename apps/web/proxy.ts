import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

const digest = (s: string) => createHash("sha256").update(s).digest();

/** HTTP Basic login for every page and API route, active once DASHBOARD_PASSWORD is set. */
export function proxy(request: NextRequest): NextResponse {
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) return NextResponse.next();
  const expected = `Basic ${Buffer.from(`${process.env.DASHBOARD_USER || "analyst"}:${password}`).toString("base64")}`;
  if (timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(expected))) return NextResponse.next();
  return new NextResponse("Sign in to continue", { status: 401, headers: { "www-authenticate": 'Basic realm="graphanalysis"' } });
}
