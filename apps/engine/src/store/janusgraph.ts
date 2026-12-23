import type { Transfer } from "@graphanalysis/contract";
import gremlin from "gremlin";
import type { Batch, GraphStore, NeighbourQuery, Recovery, VerdictRecord } from "./store.ts";

const TIMEOUT_MS = 20_000;
const HOUR = 3_600_000;
// @types/gremlin marks every request option as required; the driver treats them all as optional.
const REQUEST = { evaluationTimeout: TIMEOUT_MS } as gremlin.driver.RequestOptions;

/**
 * Every lookup below is index-backed: composite indexes resolve accounts, transfers and
 * bookkeeping records; a vertex-centric index orders each account's transfers by time so
 * that tracing through a hub does not scan its whole history.
 */
const SCHEMA = `
graph.tx().rollback()
m = graph.openManagement()
if (!m.containsEdgeLabel('transfer')) {
  prop = { n, t -> m.makePropertyKey(n).dataType(t).cardinality(org.janusgraph.core.Cardinality.SINGLE).make() }
  accountId = prop('accountId', String); transferId = prop('transferId', String)
  amount = prop('amount', Long); ts = prop('ts', Long)
  recordKind = prop('recordKind', String); verdictId = prop('verdictId', String)
  prop('payload', String); prop('seq', Long)
  m.makeVertexLabel('account').make(); m.makeVertexLabel('verdict').make(); m.makeVertexLabel('checkpoint').make()
  transfer = m.makeEdgeLabel('transfer').multiplicity(org.janusgraph.core.Multiplicity.MULTI).make()
  m.makeEdgeLabel('implicates').multiplicity(org.janusgraph.core.Multiplicity.SIMPLE).make()
  m.buildIndex('accountById', Vertex.class).addKey(accountId).unique().buildCompositeIndex()
  m.buildIndex('verdictById', Vertex.class).addKey(verdictId).unique().buildCompositeIndex()
  m.buildIndex('recordByKind', Vertex.class).addKey(recordKind).buildCompositeIndex()
  m.buildIndex('transferById', Edge.class).addKey(transferId).buildCompositeIndex()
  m.buildEdgeIndex(transfer, 'transferByTime', Direction.BOTH, Order.desc, ts)
  // Equality on the hour stands in for a range query, which composite indexes cannot serve.
  m.buildIndex('transferByHour', Edge.class).addKey(prop('hour', Long)).buildCompositeIndex()
  m.commit()
} else { m.rollback() }
true`;

/** A sessionless request is one transaction: the whole chunk commits or none of it does. */
const WRITE = `
ids = rows.collect { it[0] }
names = (rows.collectMany { [it[1], it[2]] } + verdicts.collectMany { it[2] }).unique()
known = g.E().has('transferId', within(ids)).values('transferId').toSet()
accounts = [:]
g.V().has('accountId', within(names)).toList().each { accounts[it.value('accountId')] = it }
account = { n -> accounts.computeIfAbsent(n, { g.addV('account').property('accountId', n).next() }) }
rows.each { r ->
  if (!known.contains(r[0])) {
    g.addE('transfer').from(account(r[1])).to(account(r[2]))
      .property('transferId', r[0]).property('amount', r[3] as Long).property('ts', r[4] as Long)
      .property('hour', Math.floorDiv(r[4] as Long, 3600000L)).iterate()
  }
}
seq = g.V().has('recordKind', 'verdict').count().next()
verdicts.each { v ->
  if (!g.V().has('verdictId', v[0]).hasNext()) {
    node = g.addV('verdict').property('verdictId', v[0]).property('recordKind', 'verdict')
      .property('seq', seq++).property('payload', v[1]).next()
    v[2].each { n -> g.addE('implicates').from(node).to(account(n)).iterate() }
  }
}
if (lastTs > 0) {
  mark = g.V().has('recordKind', 'checkpoint').tryNext()
    .orElseGet({ g.addV('checkpoint').property('recordKind', 'checkpoint').next() })
  g.V(mark).property('ts', lastTs as Long).iterate()
}
rows.size()`;

const RECOVER_TS = `g.V().has('recordKind', 'checkpoint').values('ts')`;
const RECOVER_VERDICTS = `g.V().has('recordKind', 'verdict').order().by('seq').values('payload')`;

const TRANSFERS_IN_HOUR = `g.E().has('hour', bucket as Long).has('ts', gte(since as Long)).order().by('ts', asc)`;
const PROJECT = `.project('id', 'src', 'dst', 'amount', 'ts')
  .by('transferId').by(outV().values('accountId')).by(inV().values('accountId')).by('amount').by('ts')`;
const OUTFLOWS = `g.V().has('accountId', within(accounts)).outE('transfer').has('ts', gte(boundTs as Long))
  .has('amount', gte(minAmount as Long)).order().by('ts', asc).limit(cap)${PROJECT}`;
const INFLOWS = `g.V().has('accountId', within(accounts)).inE('transfer').has('ts', lte(boundTs as Long))
  .has('amount', gte(minAmount as Long)).order().by('ts', desc).limit(cap)${PROJECT}`;

/**
 * Gremlin Server closes the socket on frames over `maxContentLength`, 64 KiB by default.
 * Half of that leaves room for the script and GraphSON type tags.
 */
const CHUNK_BYTES = 32_768;
const ROW_OVERHEAD = 48;

function* pack<T>(rows: T[]): Generator<T[]> {
  let chunk: T[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row)) + ROW_OVERHEAD;
    if (chunk.length > 0 && bytes + size > CHUNK_BYTES) {
      yield chunk;
      chunk = [];
      bytes = 0;
    }
    chunk.push(row);
    bytes += size;
  }
  if (chunk.length > 0) yield chunk;
}

export class JanusGraphStore implements GraphStore {
  readonly backend = "janusgraph";
  readonly #url: string;
  #client: gremlin.driver.Client;

  constructor(url: string) {
    this.#url = url;
    this.#client = this.#connect();
  }

  async init(): Promise<Recovery> {
    await this.#submit(SCHEMA);
    const [ts] = await this.#submit(RECOVER_TS);
    const payloads = await this.#submit(RECOVER_VERDICTS);
    return { lastTs: Number(ts ?? 0), verdicts: payloads.map((p) => JSON.parse(String(p)) as VerdictRecord) };
  }

  async write({ transfers, verdicts }: Batch): Promise<void> {
    const rows = transfers.map((t) => [t.id, t.src, t.dst, t.amount, t.ts] as const);
    for (const chunk of pack(rows)) {
      await this.#submit(WRITE, { rows: chunk, verdicts: [], lastTs: chunk.at(-1)![4] });
    }
    for (const chunk of pack(verdicts.map((v) => [v.id, JSON.stringify(v), v.implicated] as const))) {
      await this.#submit(WRITE, { rows: [], verdicts: chunk, lastTs: 0 });
    }
  }

  async neighbours(q: NeighbourQuery): Promise<Transfer[]> {
    const rows = await this.#submit(q.direction === "downstream" ? OUTFLOWS : INFLOWS, {
      accounts: q.accounts,
      boundTs: q.boundTs,
      minAmount: q.minAmount,
      cap: q.limit,
    });
    return rows.map(toTransfer);
  }

  async *since(since: number, until: number): AsyncGenerator<Transfer[]> {
    for (let hour = Math.floor(since / HOUR); hour <= Math.floor(until / HOUR); hour++) {
      yield (await this.#submit(TRANSFERS_IN_HOUR + PROJECT, { bucket: hour, since })).map(toTransfer);
    }
  }

  async close(): Promise<void> {
    await this.#client.close();
  }

  #connect(): gremlin.driver.Client {
    return new gremlin.driver.Client(this.#url, { traversalSource: "g" });
  }

  async #submit(script: string, bindings: Record<string, unknown> = {}): Promise<unknown[]> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const request = this.#client.submit(script, bindings, REQUEST);
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`JanusGraph did not respond in ${TIMEOUT_MS} ms`)), TIMEOUT_MS + 2_000);
      });
      return (await Promise.race([request, deadline])).toArray();
    } catch (error) {
      // The driver does not reliably revive a dropped socket, so transport failures get a fresh client.
      if (!(error instanceof Error && error.name === "ResponseError")) {
        const dead = this.#client;
        this.#client = this.#connect();
        void dead.close().catch(() => {});
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

function toTransfer(row: unknown): Transfer {
  const m = row as Map<string, unknown>;
  return {
    id: String(m.get("id")),
    src: String(m.get("src")),
    dst: String(m.get("dst")),
    amount: Number(m.get("amount")),
    ts: Number(m.get("ts")),
  };
}
