import type { Trace, TraceQuery, Transfer } from "@graphanalysis/contract";
import type { GraphStore } from "./store/store.ts";

const PER_HOP = 200;

/**
 * Time-respecting reachability over full history. Money can only be forwarded after it
 * arrives, so each account is expanded once, from its earliest arrival (or, upstream,
 * from its latest departure). A plain k-hop query would return causally impossible paths.
 */
export async function trace(store: GraphStore, root: string, q: TraceQuery): Promise<Trace> {
  const started = performance.now();
  const down = q.direction === "downstream";
  const reached = new Map([[root, q.from]]);
  const hops: Trace["hops"] = [];
  let truncated = false;
  let frontier = [root];

  for (let depth = 1; depth <= q.hops && frontier.length > 0; depth++) {
    const times = frontier.map((a) => reached.get(a)!);
    const found = await store.neighbours({
      accounts: frontier,
      direction: q.direction,
      boundTs: down ? Math.min(...times) : Math.max(...times),
      minAmount: q.minAmount,
      limit: PER_HOP,
    });
    truncated ||= found.length === PER_HOP;
    const causal = found.filter((t: Transfer) =>
      down ? t.ts >= reached.get(t.src)! : t.ts <= reached.get(t.dst)!,
    );
    if (causal.length === 0) break;
    hops.push({ depth, transfers: causal });
    const next = new Set<string>();
    for (const t of causal) {
      const far = down ? t.dst : t.src;
      if (reached.has(far)) continue;
      // Results are ordered nearest-in-time first, so the first sighting is the binding one.
      reached.set(far, t.ts);
      next.add(far);
    }
    frontier = [...next];
  }
  return { root, direction: q.direction, backend: store.backend, millis: performance.now() - started, truncated, hops };
}
