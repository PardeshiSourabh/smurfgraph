import { describe, expect, it } from "vitest";
import { Taint } from "../src/graph/taint.ts";
import { WindowGraph } from "../src/graph/window.ts";
import { Rng } from "../src/sim/rng.ts";
import { tx } from "./helpers.ts";

/** Independent recomputation from the raw edge list. */
function bruteForce(edges: { src: string; dst: string }[]) {
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => adj.set(a, (adj.get(a) ?? new Set()).add(b));
  for (const { src, dst } of edges) {
    if (src === dst) continue;
    link(src, dst);
    link(dst, src);
  }
  const perNode = new Map<string, number>();
  let wedges = 0;
  for (const [id, ns] of adj) {
    const list = [...ns];
    let t = 0;
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) if (adj.get(list[i]!)!.has(list[j]!)) t++;
    perNode.set(id, t);
    wedges += (list.length * (list.length - 1)) / 2;
  }
  return { perNode, wedges, triangles: [...perNode.values()].reduce((a, b) => a + b, 0) / 3 };
}

describe("WindowGraph", () => {
  it("matches brute-force topology through random insertion and expiry", () => {
    const rng = new Rng(1);
    const g = new WindowGraph(400);
    const all: ReturnType<typeof tx>[] = [];
    let ts = 0;
    for (let i = 0; i < 3_000; i++) {
      ts += rng.int(0, 3);
      const t = tx(`n${rng.int(0, 24)}`, `n${rng.int(0, 24)}`, 100, ts);
      all.push(t);
      expect(g.add(t)).toBe("accepted");
      if (i % 50 !== 0) continue;
      const live = all.filter((e) => e.ts >= ts - 400);
      const truth = bruteForce(live);
      expect(g.transfers).toBe(live.length);
      expect(g.triangles).toBe(truth.triangles);
      expect(g.transitivity).toBeCloseTo(truth.wedges ? (3 * truth.triangles) / truth.wedges : 0, 12);
      for (const [id, n] of g.nodes) expect(n.triangles).toBe(truth.perNode.get(id) ?? 0);
      expect(new Set(g.nodes.keys())).toEqual(new Set(live.flatMap((e) => [e.src, e.dst])));
    }
  });

  it("empties completely once everything expires", () => {
    const g = new WindowGraph(10);
    for (const [a, b] of [["a", "b"], ["b", "c"], ["c", "a"]] as const) g.add(tx(a, b, 1, 0));
    expect(g.triangles).toBe(1);
    g.advance(100);
    expect([g.nodes.size, g.transfers, g.triangles, g.transitivity]).toEqual([0, 0, 0, 0]);
  });

  it("refuses late and repeated transfers", () => {
    const g = new WindowGraph(100);
    const first = tx("a", "b", 1, 50);
    g.add(first);
    expect(g.add(tx("a", "c", 1, 49))).toBe("late");
    g.add(tx("b", "c", 1, 60));
    expect(g.add(first)).toBe("duplicate");
    expect(g.transfers).toBe(2);
  });
});

describe("Taint", () => {
  it("decays with distance from a confirmed account and ignores disconnected ones", () => {
    const g = new WindowGraph(1_000);
    for (const [a, b] of [["s", "a"], ["a", "b"], ["b", "c"], ["x", "y"]] as const) g.add(tx(a, b, 1, 0));
    const taint = new Taint();
    taint.refresh(g);
    expect(taint.of(g, "a")).toBe(0);
    taint.seeds.add("s");
    taint.refresh(g);
    const [s, a, b, c] = ["s", "a", "b", "c"].map((n) => taint.of(g, n)) as [number, number, number, number];
    expect(s).toBe(1);
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(c);
    expect(c).toBeGreaterThan(0);
    expect(taint.of(g, "x")).toBe(0);
  });

  it("warm-starts: an unchanged graph settles in fewer sweeps", () => {
    const rng = new Rng(3);
    const g = new WindowGraph(1_000);
    for (let i = 0; i < 400; i++) g.add(tx(`n${rng.int(0, 99)}`, `n${rng.int(0, 99)}`, 1, 0));
    const taint = new Taint();
    taint.seeds.add("n1");
    const cold = taint.refresh(g);
    expect(taint.refresh(g)).toBeLessThan(cold / 3);
  });
});
