import { createHash, timingSafeEqual } from "node:crypto";
import type { ServerResponse } from "node:http";
import { AlertQuery, ControlRequest, IngestRequest, InjectRequest, TraceQuery, VerdictRequest } from "@graphanalysis/contract";
import Fastify from "fastify";
import { z } from "zod";
import type { Config } from "./config.ts";
import type { Runtime } from "./runtime.ts";
import type { GraphStore } from "./store/store.ts";
import type { Writer } from "./store/writer.ts";
import { metrics } from "./metrics.ts";
import { trace } from "./trace.ts";

const FRAME_MS = 500;
const COMMIT_TIMEOUT_MS = 10_000;
const digest = (s: string) => createHash("sha256").update(s).digest();

export function buildServer(config: Config, runtime: Runtime, store: GraphStore, writer: Writer) {
  const app = Fastify({ logger: { level: "warn" }, bodyLimit: 1_048_576, forceCloseConnections: true });
  const viewers = new Set<ServerResponse>();

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: z.prettifyError(error) });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    return reply.code(status).send({ error: status >= 500 ? "Internal error" : (error as Error).message });
  });

  if (config.ENGINE_TOKEN !== undefined) {
    const expected = digest(`Bearer ${config.ENGINE_TOKEN}`);
    app.addHook("onRequest", async (request, reply) => {
      if (request.url === "/healthz") return;
      if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
    });
  }

  app.get("/healthz", async (_, reply) => {
    const { state } = writer.status;
    return reply.code(state === "up" ? 200 : 503).send({ store: state });
  });

  app.get("/metrics", async (_, reply) => {
    return reply.type("text/plain; version=0.0.4").send(metrics(runtime.stats(), writer.status));
  });

  // Whole frames rather than deltas: a viewer that misses one is correct again on the next.
  const broadcast = setInterval(() => {
    if (viewers.size === 0) return;
    const message = `data: ${JSON.stringify(runtime.frame())}\n\n`;
    // A viewer still draining the previous frame skips this one instead of buffering without bound.
    for (const v of viewers) if (!v.writableNeedDrain) v.write(message);
  }, FRAME_MS);
  app.addHook("onClose", async () => clearInterval(broadcast));

  app.get("/stream", (_, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
    res.write(`retry: 1000\ndata: ${JSON.stringify(runtime.frame())}\n\n`);
    viewers.add(res);
    res.on("close", () => viewers.delete(res));
  });

  app.get("/alerts", async (request) => ({ alerts: runtime.alerts(AlertQuery.parse(request.query)) }));

  app.get<{ Params: { id: string } }>("/alerts/:id", async (request, reply) => {
    return runtime.alert(request.params.id) ?? reply.code(404).send({ error: "No such alert in the window" });
  });

  app.post<{ Params: { id: string } }>("/alerts/:id/verdict", async (request, reply) => {
    const { verdict } = VerdictRequest.parse(request.body);
    if (!runtime.decide(request.params.id, verdict)) {
      return reply.code(409).send({ error: "Alert is already decided or has left the window" });
    }
    return runtime.alert(request.params.id);
  });

  app.get<{ Params: { account: string } }>("/trace/:account", async (request, reply) => {
    const query = TraceQuery.parse(request.query);
    try {
      return await trace(store, request.params.account, query);
    } catch (error) {
      request.log.error(error);
      return reply.code(503).send({ error: "Graph store is unavailable" });
    }
  });

  app.post("/control", async (request, reply) => {
    runtime.control(ControlRequest.parse(request.body));
    return reply.code(204).send();
  });

  app.post("/inject", async (request, reply) => {
    const { typology } = InjectRequest.parse(request.body);
    if (!runtime.inject(typology)) return reply.code(409).send({ error: "Engine is fed by an external source" });
    return reply.code(204).send();
  });

  app.post("/ingest", async (request, reply) => {
    if (config.SOURCE !== "external") return reply.code(409).send({ error: "Start the engine with SOURCE=external" });
    if (runtime.saturated) return reply.code(503).header("retry-after", "2").send({ error: "Store is behind" });
    const result = runtime.ingest(IngestRequest.parse(request.body).transfers);
    // Success means durable. After a 503 the sender repeats the batch, which is idempotent.
    if (await writer.committed(COMMIT_TIMEOUT_MS)) return result;
    return reply.code(503).header("retry-after", "2").send({ error: "Not stored yet; send the batch again" });
  });

  return app;
}
