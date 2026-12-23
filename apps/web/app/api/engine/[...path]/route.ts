import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** Same-origin proxy. The engine's address and token stay on the server. */
async function forward(request: NextRequest, { params }: RouteContext<"/api/engine/[...path]">): Promise<Response> {
  const { path } = await params;
  const mutation = request.method === "POST";
  // Demanding JSON forces a CORS preflight, so other sites cannot post here from a visitor's browser.
  if (mutation && !request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Expected application/json" }, { status: 415 });
  }
  const target = new URL(path.map(encodeURIComponent).join("/"), process.env.ENGINE_URL ?? "http://127.0.0.1:4000/");
  target.search = request.nextUrl.search;

  const headers = new Headers({ "content-type": "application/json" });
  if (process.env.ENGINE_TOKEN) headers.set("authorization", `Bearer ${process.env.ENGINE_TOKEN}`);
  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: mutation ? await request.text() : undefined,
      cache: "no-store",
      signal: request.signal,
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json",
        "cache-control": "no-store",
      },
    });
  } catch {
    return Response.json({ error: "Engine is unreachable" }, { status: 502 });
  }
}

export { forward as GET, forward as POST };
