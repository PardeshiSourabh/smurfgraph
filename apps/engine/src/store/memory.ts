import type { Transfer } from "@graphanalysis/contract";
import type { Batch, GraphStore, NeighbourQuery, Recovery, VerdictRecord } from "./store.ts";

const CAPACITY = 200_000;

/** Bounded, non-durable stand-in for development and tests. */
export class MemoryStore implements GraphStore {
  readonly backend = "memory";
  readonly #transfers = new Map<string, Transfer>();
  readonly #verdicts = new Map<string, VerdictRecord>();

  async init(): Promise<Recovery> {
    return { lastTs: 0, verdicts: [] };
  }
  async write({ transfers, verdicts }: Batch): Promise<void> {
    for (const t of transfers) this.#transfers.set(t.id, t);
    for (const v of verdicts) this.#verdicts.set(v.id, v);
    for (const id of this.#transfers.keys()) {
      if (this.#transfers.size <= CAPACITY) break;
      this.#transfers.delete(id);
    }
  }
  async neighbours(q: NeighbourQuery): Promise<Transfer[]> {
    const from = new Set(q.accounts);
    const down = q.direction === "downstream";
    return [...this.#transfers.values()]
      .filter((t) => from.has(down ? t.src : t.dst) && t.amount >= q.minAmount)
      .filter((t) => (down ? t.ts >= q.boundTs : t.ts <= q.boundTs))
      .sort((a, b) => (down ? a.ts - b.ts : b.ts - a.ts))
      .slice(0, q.limit);
  }
  async *since(since: number): AsyncGenerator<Transfer[]> {
    yield [...this.#transfers.values()].filter((t) => t.ts >= since).sort((a, b) => a.ts - b.ts);
  }
  async close(): Promise<void> {}
}
