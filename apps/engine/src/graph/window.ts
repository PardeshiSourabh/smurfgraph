import type { Transfer } from "@graphanalysis/contract";

/** FIFO with amortised O(1) eviction; `Array.shift` is O(n) on hub accounts. */
export class Log {
  #items: Transfer[] = [];
  #head = 0;

  get size(): number {
    return this.#items.length - this.#head;
  }
  push(t: Transfer): void {
    this.#items.push(t);
  }
  peek(): Transfer | undefined {
    return this.#items[this.#head];
  }
  shift(): Transfer | undefined {
    const t = this.#items[this.#head];
    if (t === undefined) return undefined;
    this.#head++;
    if (this.#head > 64 && this.#head * 2 > this.#items.length) {
      this.#items = this.#items.slice(this.#head);
      this.#head = 0;
    }
    return t;
  }
  /** Newest first, stopping at the first transfer older than `since`. */
  *recent(since: number): Generator<Transfer> {
    for (let i = this.#items.length - 1; i >= this.#head; i--) {
      const t = this.#items[i]!;
      if (t.ts < since) return;
      yield t;
    }
  }
}

type Pair = { count: number; volume: number; firstTs: number };

export class AccountNode {
  readonly id: string;
  readonly out = new Map<string, Pair>();
  readonly in = new Map<string, Pair>();
  readonly outLog = new Log();
  readonly inLog = new Log();
  /** Undirected simple projection: neighbours reachable by either direction. */
  readonly neighbours = new Set<string>();
  triangles = 0;

  constructor(id: string) {
    this.id = id;
  }
  get degree(): number {
    return this.neighbours.size;
  }
  get clustering(): number {
    const d = this.degree;
    return d < 2 ? 0 : (2 * this.triangles) / (d * (d - 1));
  }
}

/** `late` and `duplicate` transfers leave the graph untouched. */
export type Admission = "accepted" | "late" | "duplicate";

/**
 * Sliding-window multigraph. Degree, triangles, clustering and transitivity are
 * maintained per edge insertion and expiry, never recomputed. An update costs
 * O(min(deg u, deg v)), and only when an undirected adjacency appears or disappears.
 */
export class WindowGraph {
  readonly nodes = new Map<string, AccountNode>();
  readonly spanMs: number;
  readonly #log = new Log();
  readonly #ids = new Set<string>();
  #triangles = 0;
  #wedges = 0;
  #watermark = 0;

  constructor(spanMs: number) {
    this.spanMs = spanMs;
  }

  get transfers(): number {
    return this.#log.size;
  }
  get triangles(): number {
    return this.#triangles;
  }
  get transitivity(): number {
    return this.#wedges === 0 ? 0 : (3 * this.#triangles) / this.#wedges;
  }
  get watermark(): number {
    return this.#watermark;
  }

  add(t: Transfer): Admission {
    // Checked first, so resending a batch reports duplicates rather than late arrivals.
    if (this.#ids.has(t.id)) return "duplicate";
    if (t.ts < this.#watermark) return "late";
    this.advance(t.ts);
    const u = this.#node(t.src);
    const v = this.#node(t.dst);
    this.#log.push(t);
    this.#ids.add(t.id);
    u.outLog.push(t);
    v.inLog.push(t);
    bump(u.out, v.id, t);
    bump(v.in, u.id, t);
    if (u !== v && !u.neighbours.has(v.id)) this.#link(u, v);
    return "accepted";
  }

  advance(ts: number): void {
    if (ts <= this.#watermark) return;
    this.#watermark = ts;
    const cutoff = ts - this.spanMs;
    for (let t = this.#log.peek(); t !== undefined && t.ts < cutoff; t = this.#log.peek()) {
      this.#log.shift();
      this.#ids.delete(t.id);
      this.#evict(t);
    }
  }

  #node(id: string): AccountNode {
    let n = this.nodes.get(id);
    if (n === undefined) this.nodes.set(id, (n = new AccountNode(id)));
    return n;
  }

  #evict(t: Transfer): void {
    const u = this.nodes.get(t.src)!;
    const v = this.nodes.get(t.dst)!;
    // Per-account logs are subsequences of the global log, so heads always align.
    u.outLog.shift();
    v.inLog.shift();
    drop(u.out, v.id, t);
    drop(v.in, u.id, t);
    if (u !== v && !u.out.has(v.id) && !v.out.has(u.id)) this.#unlink(u, v);
    for (const n of [u, v]) {
      if (n.inLog.size === 0 && n.outLog.size === 0) this.nodes.delete(n.id);
    }
  }

  #link(u: AccountNode, v: AccountNode): void {
    this.#closeTriangles(u, v, 1);
    this.#wedges += u.degree + v.degree;
    u.neighbours.add(v.id);
    v.neighbours.add(u.id);
  }

  #unlink(u: AccountNode, v: AccountNode): void {
    u.neighbours.delete(v.id);
    v.neighbours.delete(u.id);
    this.#wedges -= u.degree + v.degree;
    this.#closeTriangles(u, v, -1);
  }

  #closeTriangles(u: AccountNode, v: AccountNode, sign: 1 | -1): void {
    const [small, large] = u.degree <= v.degree ? [u, v] : [v, u];
    for (const w of small.neighbours) {
      if (!large.neighbours.has(w)) continue;
      u.triangles += sign;
      v.triangles += sign;
      this.nodes.get(w)!.triangles += sign;
      this.#triangles += sign;
    }
  }
}

function bump(m: Map<string, Pair>, key: string, t: Transfer): void {
  const p = m.get(key);
  if (p === undefined) m.set(key, { count: 1, volume: t.amount, firstTs: t.ts });
  else {
    p.count++;
    p.volume += t.amount;
  }
}

function drop(m: Map<string, Pair>, key: string, t: Transfer): void {
  const p = m.get(key)!;
  if (--p.count === 0) m.delete(key);
  else p.volume -= t.amount;
}
