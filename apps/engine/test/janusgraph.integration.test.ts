import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JanusGraphStore } from "../src/store/janusgraph.ts";
import type { VerdictRecord } from "../src/store/store.ts";
import { Writer } from "../src/store/writer.ts";
import { trace } from "../src/trace.ts";

const url = process.env.JANUSGRAPH_TEST_URL;

/** Runs against a real server: `JANUSGRAPH_TEST_URL=ws://127.0.0.1:8182/gremlin npm test`. */
describe.skipIf(url === undefined)("JanusGraphStore", () => {
  const run = randomUUID().slice(0, 8);
  const acct = (n: string) => `${run}-${n}`;
  const base = Date.now();
  const row = (n: number, src: string, dst: string, amount: number, at: number) => ({
    id: `${run}-t${n}`, src: acct(src), dst: acct(dst), amount, ts: base + at,
  });
  const transfers = [row(1, "a", "b", 100_000, 10), row(2, "b", "x", 99_000, 5), row(3, "b", "c", 98_000, 20), row(4, "b", "c", 100, 21)];
  const verdict: VerdictRecord = {
    id: `${run}-v`, key: "cycle:a,b", pattern: "cycle", verdict: "confirmed", reviewer: "analyst",
    decidedAt: base, implicated: [acct("a"), acct("b")], features: { bias: 1, taint: 0.25 },
  };
  let store: JanusGraphStore;
  let writer: Writer;

  // The writer retries until the server answers, which also covers a container still booting.
  beforeAll(async () => {
    store = new JanusGraphStore(url!);
    writer = new Writer(store);
    await writer.start();
  }, 120_000);
  afterAll(() => writer.stop());

  it("writes a batch once however often it is retried", async () => {
    for (let i = 0; i < 3; i++) await store.write({ transfers, verdicts: [verdict] });
    const out = await store.neighbours({ accounts: [acct("b")], direction: "downstream", boundTs: 0, minAmount: 0, limit: 50 });
    expect(out).toEqual([transfers[1], transfers[2], transfers[3]]);
    const recovered = await store.init();
    expect(recovered.lastTs).toBe(transfers.at(-1)!.ts);
    expect(recovered.verdicts.filter((v) => v.id === verdict.id)).toEqual([verdict]);
  });

  it("accepts a full batch of maximum-length ids despite the server's frame limit", async () => {
    const wide = (s: string) => `${run}-${s}`.padEnd(64, "x");
    const big = Array.from({ length: 500 }, (_, i) => ({
      id: wide(`big${i}`), src: wide(`s${i}`), dst: wide("sink"), amount: 1_000, ts: base + 1_000 + i,
    }));
    await store.write({ transfers: big, verdicts: [] });
    const got = await store.neighbours({ accounts: [wide("sink")], direction: "upstream", boundTs: base + 9_999, minAmount: 0, limit: 1_000 });
    expect(got).toHaveLength(500);
  });

  it("streams history back in order, from any point in time", async () => {
    const mine: string[] = [];
    for await (const hour of store.since(base + 10, base + 21)) {
      mine.push(...hour.filter((t) => t.id.startsWith(`${run}-t`)).map((t) => t.id));
    }
    expect(mine).toEqual([`${run}-t1`, `${run}-t3`, `${run}-t4`]);
  });

  it("applies time, amount and limit bounds in both directions", async () => {
    const q = { accounts: [acct("b"), acct("c")], minAmount: 50_000, limit: 50 };
    const ids = async (direction: "downstream" | "upstream", at: number, limit = 50) =>
      (await store.neighbours({ ...q, direction, boundTs: base + at, limit })).map((t) => t.id);
    expect(await ids("downstream", 10)).toEqual([`${run}-t3`]);
    expect(await ids("upstream", 100)).toEqual([`${run}-t3`, `${run}-t1`]);
    expect(await ids("upstream", 100, 1)).toEqual([`${run}-t3`]);
  });

  it("traces causally through the real graph", async () => {
    const t = await trace(store, acct("a"), { direction: "downstream", from: base, hops: 4, minAmount: 50_000 });
    expect(t.hops.map((h) => h.transfers.map((x) => x.id))).toEqual([[`${run}-t1`], [`${run}-t3`]]);
  });
});
