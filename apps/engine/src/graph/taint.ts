import type { WindowGraph } from "./window.ts";

const DAMPING = 0.85;
/** L1 change per sweep. The consumer is a square-rooted ratio in [0, 1]; more digits buy nothing. */
const TOLERANCE = 1e-4;
const MAX_SWEEPS = 60;

/**
 * Personalised PageRank from confirmed accounts over the undirected window graph,
 * degree-normalised so that hubs are not implicated merely by being hubs. Each
 * refresh packs the graph into flat arrays once and warm-starts from the last vector.
 */
export class Taint {
  #rank = new Map<string, number>();
  #scale = 0;
  readonly seeds = new Set<string>();

  of(graph: WindowGraph, id: string): number {
    if (this.seeds.has(id)) return 1;
    const degree = graph.nodes.get(id)?.degree ?? 0;
    if (degree === 0 || this.#scale === 0) return 0;
    return Math.min(1, Math.sqrt((this.#rank.get(id) ?? 0) / degree / this.#scale));
  }

  /** Returns the number of sweeps used. */
  refresh(graph: WindowGraph): number {
    const nodes = [...graph.nodes.values()];
    const index = new Map(nodes.map((n, i) => [n.id, i]));
    const seeds = [...this.seeds].flatMap((s) => index.get(s) ?? []);
    if (seeds.length === 0) {
      this.#rank.clear();
      this.#scale = 0;
      return 0;
    }

    const offset = new Uint32Array(nodes.length + 1);
    nodes.forEach((n, i) => (offset[i + 1] = offset[i]! + n.degree));
    const target = new Uint32Array(offset[nodes.length]!);
    nodes.forEach((n, i) => {
      let at = offset[i]!;
      for (const id of n.neighbours) target[at++] = index.get(id)!;
    });

    let rank = Float64Array.from(nodes, (n) => this.#rank.get(n.id) ?? 0);
    let next = new Float64Array(nodes.length);
    const restart = (mass: number) => {
      for (const s of seeds) next[s]! += mass / seeds.length;
    };
    let sweeps = 0;
    for (let delta = Infinity; delta > TOLERANCE && sweeps < MAX_SWEEPS; sweeps++) {
      next.fill(0);
      let dangling = 0;
      for (let i = 0; i < nodes.length; i++) {
        const from = offset[i]!;
        const to = offset[i + 1]!;
        if (from === to) dangling += rank[i]!;
        const share = (DAMPING * rank[i]!) / (to - from);
        for (let k = from; k < to; k++) next[target[k]!]! += share;
      }
      restart(1 - DAMPING + DAMPING * dangling);
      delta = 0;
      for (let i = 0; i < nodes.length; i++) delta += Math.abs(next[i]! - rank[i]!);
      [rank, next] = [next, rank];
    }

    this.#rank = new Map(nodes.map((n, i) => [n.id, rank[i]!]));
    this.#scale = Math.max(...seeds.map((s) => (nodes[s]!.degree > 0 ? rank[s]! / nodes[s]!.degree : 0)));
    return sweeps;
  }
}
