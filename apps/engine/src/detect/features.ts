import type { Pattern } from "@graphanalysis/contract";
import { FEATURES } from "@graphanalysis/contract";
import type { WindowGraph } from "../graph/window.ts";
import type { Settings } from "../settings.ts";
import type { Candidate } from "./detectors.ts";

const HOUR = 3_600_000;

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** Dense vector in `FEATURES` order, every component in [0, 1]. */
export function features(
  c: Candidate,
  graph: WindowGraph,
  taintOf: (id: string) => number,
  { structuring }: Settings,
): number[] {
  const { evidence, focal, pattern } = c;
  const first = evidence[0]!;
  const last = evidence[evidence.length - 1]!;
  const n = evidence.length;
  const amounts = evidence.map((e) => e.amount);
  const total = amounts.reduce((a, b) => a + b, 0);
  const mean = total / n;
  const cv = Math.sqrt(amounts.reduce((a, x) => a + (x - mean) ** 2, 0) / n) / mean;
  const node = graph.nodes.get(focal);
  const novel = evidence.filter((e) => (graph.nodes.get(e.src)?.out.get(e.dst)?.firstTs ?? 0) >= first.ts).length;

  const byName: Record<(typeof FEATURES)[number], number> = {
    bias: 1,
    structuring: amounts.filter((a) => a >= structuring.from && a < structuring.to).length / n,
    conservation: conservation(c, graph),
    velocity: Math.exp(-(last.ts - first.ts) / Math.max(1, n - 1) / HOUR),
    novelty: novel / n,
    magnitude: clamp(Math.log10(total / 10_000) / 4),
    uniformity: 1 - clamp(cv),
    clustering: node?.clustering ?? 0,
    hubness: clamp(Math.log(1 + (node?.degree ?? 0)) / Math.log(200)),
    taint: Math.max(...accountsOf(c).map(taintOf)),
    ...oneHot(pattern),
  };
  return FEATURES.map((f) => byName[f]);
}

export function accountsOf(c: Pick<Candidate, "evidence" | "focal">): string[] {
  return [...new Set([c.focal, ...c.evidence.flatMap((e) => [e.src, e.dst])])];
}

/** How much of the value entering the focal account leaves it again: ~1 for conduits, ~0 for endpoints. */
function conservation(c: Candidate, graph: WindowGraph): number {
  if (c.pattern === "cycle" || c.pattern === "pass_through") {
    const a = c.evidence[0]!.amount;
    const b = c.evidence[c.evidence.length - 1]!.amount;
    return Math.min(a, b) / Math.max(a, b);
  }
  const node = graph.nodes.get(c.focal);
  if (node === undefined) return 0;
  const since = c.evidence[0]!.ts - 2 * HOUR;
  const sum = (log: Iterable<{ amount: number }>) => {
    let s = 0;
    for (const e of log) s += e.amount;
    return s;
  };
  const inflow = sum(node.inLog.recent(since));
  const outflow = sum(node.outLog.recent(since));
  return inflow === 0 || outflow === 0 ? 0 : Math.min(inflow, outflow) / Math.max(inflow, outflow);
}

function oneHot(p: Pattern) {
  return {
    is_cycle: +(p === "cycle"),
    is_fan_in: +(p === "fan_in"),
    is_fan_out: +(p === "fan_out"),
    is_pass_through: +(p === "pass_through"),
  };
}
