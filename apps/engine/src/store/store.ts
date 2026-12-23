import type { Pattern, Reviewer, StoreStatus, TraceDirection, Transfer, Verdict } from "@graphanalysis/contract";

export type VerdictRecord = {
  id: string;
  /** Identity of the behaviour decided, so a restart does not raise it again. */
  key: string;
  pattern: Pattern;
  verdict: Verdict;
  reviewer: Reviewer;
  decidedAt: number;
  implicated: string[];
  features: Record<string, number>;
};

export type Batch = { transfers: Transfer[]; verdicts: VerdictRecord[] };

/** What a restarted engine needs in order to resume. */
export type Recovery = { lastTs: number; verdicts: VerdictRecord[] };

export type NeighbourQuery = {
  accounts: string[];
  direction: TraceDirection;
  /** Lower bound on `ts` when tracing downstream, upper bound when tracing upstream. */
  boundTs: number;
  minAmount: number;
  limit: number;
};

/** Durable history. `write` must be idempotent and apply in order: after a failure the whole batch is sent again. */
export interface GraphStore {
  readonly backend: StoreStatus["backend"];
  init(): Promise<Recovery>;
  write(batch: Batch): Promise<void>;
  /** Transfers leaving (downstream) or entering (upstream) the accounts, nearest in time first. */
  neighbours(q: NeighbourQuery): Promise<Transfer[]>;
  /** Transfers with `ts >= since`, oldest first; refills the window after a restart. */
  since(since: number, until: number): AsyncIterable<Transfer[]>;
  close(): Promise<void>;
}
