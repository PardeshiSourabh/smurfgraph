import { setTimeout as sleep } from "node:timers/promises";
import type { Transfer } from "@graphanalysis/contract";
import { Frame, Trace } from "@graphanalysis/contract";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { Intelligence } from "../src/intelligence.ts";
import { Runtime } from "../src/runtime.ts";
import { DEFAULTS } from "../src/settings.ts";
import { buildServer } from "../src/server.ts";
import { Simulator } from "../src/sim/simulator.ts";
import { MemoryStore } from "../src/store/memory.ts";
import type { Batch } from "../src/store/store.ts";
import { Writer } from "../src/store/writer.ts";
import { trace } from "../src/trace.ts";
import { tx } from "./helpers.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe("Simulator", () => {
  it("is deterministic, time-ordered and never leaks ground truth", () => {
    const run = () => new Simulator(3, 1_000).advance(2 * DAY);
    const a = run();
    expect(a).toEqual(run());
    expect(a.length).toBeGreaterThan(4_000);
    expect(new Set(a.map((t) => t.id)).size).toBe(a.length);
    a.forEach((t, i) => i > 0 && expect(t.ts).toBeGreaterThanOrEqual(a[i - 1]!.ts));
    for (const t of a) expect(Object.keys(t).sort()).toEqual(["amount", "dst", "id", "src", "ts"]);
  });
  it("emits the same stream whatever the step size", () => {
    const whole = new Simulator(4, 0).advance(DAY);
    const sim = new Simulator(4, 0);
    const stepped: Transfer[] = [];
    while (sim.clock < DAY) stepped.push(...sim.advance(7 * MIN));
    expect(stepped.filter((t) => t.ts <= DAY - 7 * MIN)).toEqual(whole.filter((t) => t.ts <= DAY - 7 * MIN));
  });
});

describe("Intelligence", () => {
  const ring = (at: number) => [
    tx("a", "b", 900_000, at),
    tx("b", "c", 890_000, at + 10 * MIN),
    tx("c", "a", 880_000, at + 20 * MIN),
  ];

  it("rescores open alerts when a related one is confirmed, and replays to the same model", () => {
    const intel = new Intelligence(DEFAULTS);
    ring(0).forEach((t) => intel.ingest(t));
    intel.ingest(tx("a", "m", 700_000, 30 * MIN));
    intel.ingest(tx("m", "z", 690_000, 40 * MIN));
    const cycle = intel.alerts().find((a) => a.pattern === "cycle")!;
    const mule = intel.alerts().find((a) => a.focal === "m")!;
    const record = intel.decide(cycle.id, "confirmed", "analyst")!;
    expect(intel.alert(mule.id)!.score).toBeGreaterThan(mule.score);
    expect(intel.decide(cycle.id, "dismissed", "analyst")).toBeNull();

    const restored = new Intelligence(DEFAULTS);
    restored.replay(record);
    expect(restored.model.mean).toEqual(intel.model.mean);
    expect(restored.taint.seeds).toEqual(intel.taint.seeds);
    // Refilling the window after a restart must not raise the decided case again.
    ring(0).forEach((t) => restored.ingest(t));
    expect(restored.alerts().map((a) => a.pattern)).not.toContain("cycle");
  });

  it("does not reopen decided behaviour within the suppression period", () => {
    const intel = new Intelligence(DEFAULTS);
    ring(0).forEach((t) => intel.ingest(t));
    for (const a of intel.alerts()) intel.decide(a.id, "dismissed", "analyst");
    expect(ring(60 * MIN).flatMap((t) => intel.ingest(t).opened)).toEqual([]);
    expect(ring(20 * 60 * MIN).flatMap((t) => intel.ingest(t).opened).length).toBeGreaterThan(0);
  });
});

describe("Writer", () => {
  it("retries a failed batch without losing or reordering anything", async () => {
    let failures = 2;
    const seen: string[] = [];
    class Flaky extends MemoryStore {
      override async write(b: Batch): Promise<void> {
        if (failures-- > 0) throw new Error("down");
        seen.push(...b.transfers.map((t) => t.id));
      }
    }
    const writer = new Writer(new Flaky(), 1_000);
    await writer.start();
    const sent = Array.from({ length: 1_200 }, (_, i) => tx("a", "b", 1, i));
    sent.forEach((t) => writer.transfer(t));
    expect(writer.saturated).toBe(true);
    while (writer.status.pending > 0) await sleep(20);
    expect(seen).toEqual(sent.map((t) => t.id));
    expect(writer.status).toMatchObject({ state: "up", written: 1_200, error: null });
    await writer.stop();
  });
});

describe("Writer.committed", () => {
  it("reports whether everything enqueued so far has reached the store", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    class Slow extends MemoryStore {
      override write = () => gate;
    }
    const writer = new Writer(new Slow());
    await writer.start();
    writer.transfer(tx("a", "b", 1, 1));
    expect(await writer.committed(60)).toBe(false);
    release();
    expect(await writer.committed(1_000)).toBe(true);
    await writer.stop();
  });
});

describe("trace", () => {
  it("follows money only forward in time", async () => {
    const store = new MemoryStore();
    const early = tx("b", "x", 100_000, 5);
    await store.write({ transfers: [tx("a", "b", 100_000, 10), early, tx("b", "c", 90_000, 20), tx("c", "a", 80_000, 30)], verdicts: [] });
    const q = { hops: 5, minAmount: 0 };
    const down = await trace(store, "a", { ...q, direction: "downstream", from: 0 });
    expect(down.hops.map((h) => h.transfers.map((t) => t.src + t.dst))).toEqual([["ab"], ["bc"], ["ca"]]);
    const up = await trace(store, "c", { ...q, direction: "upstream", from: 25 });
    expect(up.hops.map((h) => h.transfers.map((t) => t.src + t.dst))).toEqual([["bc"], ["ab"]]);
  });
});

describe("HTTP", () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const f of cleanup.splice(0)) await f();
  });
  async function boot(env: Record<string, string> = {}) {
    const config = loadConfig({ GRAPH_STORE: "memory", ...env });
    const store = new MemoryStore();
    const writer = new Writer(store);
    const runtime = new Runtime(config, DEFAULTS, writer, await writer.start());
    const app = buildServer(config, runtime, store, writer);
    cleanup.push(async () => {
      runtime.stop();
      await app.close();
      await writer.stop();
    });
    return { app, runtime, writer };
  }

  it("ingests external batches, opens an alert, accepts one verdict and serves the trace", async () => {
    const { app, runtime } = await boot({ SOURCE: "external" });
    const transfers = [tx("a", "b", 900_000, 1_000), tx("b", "c", 890_000, 2_000), tx("c", "a", 880_000, 3_000)];
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });

    const ingested = (await post("/ingest", { transfers: transfers.toReversed() })).json();
    expect(ingested).toMatchObject({ accepted: 3, late: 0 });
    expect((await post("/ingest", { transfers: [tx("a", "b", 1, 5)] })).json()).toMatchObject({ accepted: 0, late: 1 });

    expect((await post("/ingest", { transfers })).json()).toEqual({ accepted: 0, late: 0, duplicate: 3, alerts: [] });

    const [id] = ingested.alerts;
    const open = (await app.inject("/alerts?status=open")).json().alerts;
    expect(open.map((a: { id: string }) => a.id)).toContain(id);
    expect(open.map((a: { score: number }) => a.score)).toEqual(open.map((a: { score: number }) => a.score).sort().reverse());
    expect((await app.inject("/alerts?minScore=2")).statusCode).toBe(400);
    expect((await app.inject("/metrics")).body).toMatch(/^graphanalysis_transfers_stored_total 3$/m);
    expect((await post(`/alerts/${id}/verdict`, { verdict: "confirmed" })).json()).toMatchObject({ status: "confirmed", reviewer: "analyst" });
    expect((await post(`/alerts/${id}/verdict`, { verdict: "dismissed" })).statusCode).toBe(409);

    const traced = Trace.parse((await app.inject("/trace/a?from=0")).json());
    expect(traced.hops).toHaveLength(3);
    const frame = Frame.parse(runtime.frame());
    expect(frame.model.quality).toBeNull();
    expect(frame.stats.labels).toBe(1);
  });

  it("rejects malformed input and simulator-mode ingestion", async () => {
    const { app } = await boot();
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });
    expect((await post("/control", { speed: 9_999 })).statusCode).toBe(400);
    expect((await post("/control", { nope: true })).statusCode).toBe(400);
    expect((await post("/inject", { typology: "nope" })).statusCode).toBe(400);
    expect((await post("/inject", { typology: "smurfing" })).statusCode).toBe(204);
    expect((await post("/ingest", { transfers: [tx("a", "b", 1, 1)] })).statusCode).toBe(409);
    expect((await app.inject("/trace/a?from=0&hops=99")).statusCode).toBe(400);
    expect((await app.inject("/alerts/missing")).statusCode).toBe(404);
  });

  it("requires the bearer token everywhere except /healthz", async () => {
    const token = "0123456789abcdef";
    const { app } = await boot({ ENGINE_TOKEN: token });
    expect((await app.inject("/healthz")).statusCode).toBe(200);
    expect((await app.inject("/alerts/x")).statusCode).toBe(401);
    expect((await app.inject({ url: "/alerts/x", headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(404);
  });
});
