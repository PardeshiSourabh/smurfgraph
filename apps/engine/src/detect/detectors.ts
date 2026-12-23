import type { Pattern, Transfer } from "@graphanalysis/contract";
import type { WindowGraph } from "../graph/window.ts";
import type { Settings } from "../settings.ts";

const MIN = 60_000;

export type Candidate = {
  pattern: Pattern;
  focal: string;
  /** Alerts with the same key describe the same behaviour and are merged. */
  key: string;
  evidence: Transfer[];
};

/**
 * Local pattern search around a transfer that was just inserted. Each detector
 * touches only the time-bounded neighbourhood of the new edge. These are
 * deliberately high-recall proposals; separating benign look-alikes is the model's job.
 */
export function detect(graph: WindowGraph, t: Transfer, s: Settings): Candidate[] {
  return [
    fan(graph, t, "fan_in", s.fan),
    fan(graph, t, "fan_out", s.fan),
    passThrough(graph, t, s.passThrough),
    cycle(graph, t, s.cycle),
  ].filter((c) => c !== null);
}

function fan(
  graph: WindowGraph,
  t: Transfer,
  pattern: "fan_in" | "fan_out",
  { windowMinutes, counterparties }: Settings["fan"],
): Candidate | null {
  const focal = pattern === "fan_in" ? t.dst : t.src;
  const node = graph.nodes.get(focal)!;
  if ((pattern === "fan_in" ? node.in : node.out).size < counterparties) return null;
  const evidence: Transfer[] = [];
  const seen = new Set<string>();
  for (const e of (pattern === "fan_in" ? node.inLog : node.outLog).recent(t.ts - windowMinutes * MIN)) {
    evidence.push(e);
    seen.add(pattern === "fan_in" ? e.src : e.dst);
  }
  if (seen.size < counterparties) return null;
  return { pattern, focal, key: `${pattern}:${focal}`, evidence: evidence.reverse() };
}

function passThrough(
  graph: WindowGraph,
  t: Transfer,
  { windowMinutes, minAmount, minRatio, maxRatio }: Settings["passThrough"],
): Candidate | null {
  if (t.amount < minAmount) return null;
  for (const e of graph.nodes.get(t.src)!.inLog.recent(t.ts - windowMinutes * MIN)) {
    const ratio = t.amount / e.amount;
    if (ratio < minRatio || ratio > maxRatio || e.src === t.dst) continue;
    return { pattern: "pass_through", focal: t.src, key: `pass_through:${t.src}`, evidence: [e, t] };
  }
  return null;
}

/**
 * The new edge u->v closes a cycle when a time-ordered path v->...->u precedes it.
 * Depth-first search walks backwards from u, bounded by length, amount drift and an
 * edge budget so that a hub cannot stall ingestion.
 */
function cycle(
  graph: WindowGraph,
  t: Transfer,
  { windowMinutes, minLength, maxLength, minHopRatio, maxHopRatio, searchBudget }: Settings["cycle"],
): Candidate | null {
  if (t.src === t.dst || !graph.nodes.get(t.dst)!.outLog.size) return null;
  const since = t.ts - windowMinutes * MIN;
  const path: Transfer[] = [t];
  const visited = new Set([t.src]);
  let remaining = searchBudget;

  const walk = (at: string, before: Transfer): boolean => {
    for (const e of graph.nodes.get(at)!.inLog.recent(since)) {
      if (--remaining < 0) return false;
      if (e.ts >= before.ts) continue;
      const ratio = e.amount / before.amount;
      if (ratio < minHopRatio || ratio > maxHopRatio) continue;
      if (e.src === t.dst) {
        if (path.length + 1 < minLength) continue;
        path.push(e);
        return true;
      }
      if (path.length + 2 > maxLength || visited.has(e.src)) continue;
      visited.add(e.src);
      path.push(e);
      if (walk(e.src, e)) return true;
      path.pop();
      visited.delete(e.src);
    }
    return false;
  };

  if (!walk(t.src, t)) return null;
  const evidence = path.reverse();
  const members = evidence.map((e) => e.src).sort();
  return { pattern: "cycle", focal: t.dst, key: `cycle:${members.join(",")}`, evidence };
}
