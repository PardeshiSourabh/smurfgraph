import type { Transfer } from "@graphanalysis/contract";
import { FEATURES } from "@graphanalysis/contract";
import { describe, expect, it } from "vitest";
import { detect } from "../src/detect/detectors.ts";
import { features } from "../src/detect/features.ts";
import { DEFAULTS, Settings } from "../src/settings.ts";
import { WindowGraph } from "../src/graph/window.ts";
import { tx } from "./helpers.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Feeds transfers in and returns what the final one triggered. */
function feed(transfers: Transfer[], settings = DEFAULTS) {
  const graph = new WindowGraph(2 * DAY);
  let found: ReturnType<typeof detect> = [];
  for (const t of transfers) {
    graph.add(t);
    found = detect(graph, t, settings);
  }
  return { graph, found, patterns: found.map((c) => c.pattern) };
}

describe("cycle", () => {
  it("fires when the last leg closes a time-ordered ring", () => {
    const legs = [tx("a", "b", 10_000, 0), tx("b", "c", 9_800, MIN), tx("c", "a", 9_600, 2 * MIN)];
    const { found } = feed(legs);
    expect(found.find((c) => c.pattern === "cycle")).toMatchObject({ focal: "a", evidence: legs });
  });
  it("ignores a ring whose legs are out of causal order", () => {
    expect(feed([tx("b", "c", 9_800, 0), tx("a", "b", 10_000, MIN), tx("c", "a", 9_600, 2 * MIN)]).patterns).not.toContain("cycle");
  });
  it("ignores a refund, and a ring whose amounts do not match", () => {
    expect(feed([tx("a", "b", 10_000, 0), tx("b", "a", 10_000, MIN)]).patterns).not.toContain("cycle");
    expect(feed([tx("a", "b", 10_000, 0), tx("b", "c", 500, MIN), tx("c", "a", 9_600, 2 * MIN)]).patterns).not.toContain("cycle");
  });
  it("stays bounded on a hub", () => {
    const legs = Array.from({ length: 6_000 }, (_, i) => tx(`p${i % 1500}`, "hub", 10_000, i));
    const { graph } = feed(legs);
    graph.add(tx("z", "p0", 10_000, 6_001));
    const closing = tx("hub", "z", 10_000, 6_002);
    graph.add(closing);
    const started = performance.now();
    detect(graph, closing, DEFAULTS);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("fans", () => {
  it("need eight distinct counterparties, not eight transfers", () => {
    const repeat = Array.from({ length: 12 }, (_, i) => tx(`s${i % 4}`, "hub", 1_000, i * MIN));
    expect(feed(repeat).patterns).not.toContain("fan_in");
    const distinct = Array.from({ length: 8 }, (_, i) => tx(`s${i}`, "hub", 1_000, i * MIN));
    expect(feed(distinct).patterns).toContain("fan_in");
    expect(feed(distinct.map((t) => ({ ...t, src: t.dst, dst: t.src }))).patterns).toContain("fan_out");
  });
  it("ignore counterparties spread wider than the detection window", () => {
    expect(feed(Array.from({ length: 8 }, (_, i) => tx(`s${i}`, "hub", 1_000, i * 60 * MIN))).patterns).toEqual([]);
  });
});

describe("pass-through", () => {
  it("fires on prompt forwarding of nearly the same amount", () => {
    expect(feed([tx("a", "m", 100_000, 0), tx("m", "b", 97_000, 20 * MIN)]).patterns).toEqual(["pass_through"]);
  });
  it.each([
    ["too small", 10_000, 9_700, 20 * MIN],
    ["too slow", 100_000, 97_000, 180 * MIN],
    ["mostly retained", 100_000, 60_000, 20 * MIN],
  ])("does not fire when %s", (_, inbound, outbound, delay) => {
    expect(feed([tx("a", "m", inbound, 0), tx("m", "b", outbound, delay)]).patterns).toEqual([]);
  });
});

it("thresholds come from settings", () => {
  const three = Array.from({ length: 3 }, (_, i) => tx(`s${i}`, "hub", 1_000, i * MIN));
  expect(feed(three).patterns).toEqual([]);
  expect(feed(three, Settings.parse({ fan: { counterparties: 3 } })).patterns).toEqual(["fan_in"]);
  expect(() => Settings.parse({ fan: { counterpartys: 3 } })).toThrow();
});

it("features stay within [0, 1] in contract order", () => {
  const { graph, found } = feed(Array.from({ length: 10 }, (_, i) => tx(`s${i}`, "hub", 900_000, i * MIN)));
  const x = features(found[0]!, graph, () => 0.5, DEFAULTS);
  expect(x).toHaveLength(FEATURES.length);
  for (const v of x) expect(v >= 0 && v <= 1).toBe(true);
  expect(x[FEATURES.indexOf("structuring")]).toBe(1);
  expect(x[FEATURES.indexOf("taint")]).toBe(0.5);
  expect(x[FEATURES.indexOf("is_fan_in")]).toBe(1);
});
