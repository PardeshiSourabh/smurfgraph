import { setTimeout as sleep } from "node:timers/promises";
import type { StoreStatus, Transfer } from "@graphanalysis/contract";
import type { GraphStore, Recovery, VerdictRecord } from "./store.ts";

const BATCH = 500;
const IDLE_MS = 50;
const POLL_MS = 20;
const BACKOFF = { from: 250, to: 10_000 };

/**
 * Write-behind queue between the hot path and the store. Nothing is dropped: a failed
 * batch is retried until it commits, and `saturated` tells producers to stop meanwhile.
 */
export class Writer {
  readonly #store: GraphStore;
  readonly #capacity: number;
  readonly #transfers: Transfer[] = [];
  readonly #verdicts: VerdictRecord[] = [];
  #state: StoreStatus["state"] = "connecting";
  #error: string | null = null;
  #written = 0;
  #enqueued = 0;
  #stopping = false;
  #loop: Promise<void> | null = null;

  constructor(store: GraphStore, capacity = 20_000) {
    this.#store = store;
    this.#capacity = capacity;
  }

  get saturated(): boolean {
    return this.#transfers.length >= this.#capacity;
  }
  get status(): StoreStatus {
    return {
      backend: this.#store.backend,
      state: this.#state,
      written: this.#written,
      pending: this.#transfers.length + this.#verdicts.length,
      error: this.#error,
    };
  }

  /** Blocks until the store answers, because recovery must precede the first event. */
  async start(): Promise<Recovery> {
    const recovery = await this.#persist(() => this.#store.init());
    if (recovery === null) throw new Error("stopped before the store became available");
    this.#loop = this.#drain();
    return recovery;
  }

  transfer(t: Transfer): void {
    this.#transfers.push(t);
    this.#enqueued++;
  }
  verdict(v: VerdictRecord): void {
    this.#verdicts.push(v);
  }

  /** Resolves true once everything enqueued so far is committed, or false at the deadline. */
  async committed(timeoutMs: number): Promise<boolean> {
    const target = this.#enqueued;
    for (const deadline = Date.now() + timeoutMs; this.#written < target; ) {
      if (Date.now() >= deadline) return false;
      await sleep(POLL_MS);
    }
    return true;
  }

  /** Flushes what the store will still take, then closes it. */
  async stop(): Promise<void> {
    this.#stopping = true;
    await this.#loop;
    const { pending, error } = this.status;
    if (pending > 0) console.error(`writer: stopped with ${pending} records unwritten (${error})`);
    await this.#store.close();
  }

  async #drain(): Promise<void> {
    for (;;) {
      if (this.status.pending === 0) {
        if (this.#stopping) return;
        await sleep(IDLE_MS);
        continue;
      }
      const transfers = this.#transfers.slice(0, BATCH);
      const verdicts = this.#verdicts.slice(0, BATCH);
      const done = await this.#persist(async () => {
        await this.#store.write({ transfers, verdicts });
        return true;
      });
      if (done === null) return;
      this.#transfers.splice(0, transfers.length);
      this.#verdicts.splice(0, verdicts.length);
      this.#written += transfers.length;
    }
  }

  /** Retries with exponential backoff; gives up (null) only when stopping. */
  async #persist<T>(work: () => Promise<T>): Promise<T | null> {
    for (let wait = BACKOFF.from; ; wait = Math.min(wait * 2, BACKOFF.to)) {
      try {
        const result = await work();
        this.#state = "up";
        this.#error = null;
        return result;
      } catch (error) {
        this.#error = error instanceof Error ? error.message : String(error);
        if (this.#state === "up") this.#state = "retrying";
        if (this.#stopping) return null;
        await sleep(wait);
      }
    }
  }
}
