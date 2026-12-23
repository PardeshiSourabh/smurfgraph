import type { AlertQuery, AlertSummary, ControlRequest, Frame, IngestResponse, Transfer, Typology, Verdict } from "@graphanalysis/contract";
import { FEATURES } from "@graphanalysis/contract";
import type { Config } from "./config.ts";
import { Intelligence } from "./intelligence.ts";
import type { Ingested } from "./intelligence.ts";
import { Evaluator, isIllicit } from "./learn/evaluator.ts";
import { PRIOR } from "./learn/model.ts";
import type { Settings } from "./settings.ts";
import { Simulator } from "./sim/simulator.ts";
import type { Recovery } from "./store/store.ts";
import type { Writer } from "./store/writer.ts";

const MIN = 60_000;
const TICK_MS = 100;
/** Longest stall the clock will catch up on; beyond this the simulation simply slows down. */
const MAX_STEP_MS = 500;
const MAINTAIN_MS = 1_000;
/** One oracle label per this much simulated time: a fixed review budget, not unlimited truth. */
const ORACLE_EVERY = 90 * MIN;
const VIEW = { alerts: 60, tape: 14, nodes: 150, edges: 420 };

export class Runtime {
  readonly #config: Config;
  readonly #writer: Writer;
  readonly #intel: Intelligence;
  readonly #sim: Simulator | null;
  readonly #evaluator = new Evaluator();
  readonly #latency = new Float64Array(2048);
  readonly #tape: Transfer[] = [];
  readonly #rate: { at: number; ingested: number }[] = [];
  #control = { running: true, speed: 30, autoReview: true };
  #ingested = 0;
  #late = 0;
  #nextOracle = 0;
  #lastTick = 0;
  #lastMaintain = 0;
  #timer: NodeJS.Timeout | null = null;

  constructor(config: Config, settings: Settings, writer: Writer, recovery: Recovery) {
    this.#config = config;
    this.#writer = writer;
    const start = Math.max(Date.now(), recovery.lastTs + 1);
    this.#intel = new Intelligence(settings, start.toString(36));
    for (const v of recovery.verdicts) this.#intel.replay(v);
    this.#sim = config.SOURCE === "simulator" ? new Simulator(config.SEED, start) : null;
    this.#control.autoReview = this.#sim !== null && config.AUTO_REVIEW;
  }

  /** Refills the window from stored history without storing it again. */
  restore(transfers: Transfer[]): void {
    for (const t of transfers) this.#intel.ingest(t);
    this.#intel.maintain();
  }

  start(): void {
    this.#lastTick = performance.now();
    this.#timer = setInterval(() => this.#tick(), TICK_MS);
  }
  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
  }

  get saturated(): boolean {
    return this.#writer.saturated;
  }

  /** Accepts a batch in any order. Safe to repeat: known transfers are ignored. */
  ingest(transfers: Transfer[]): IngestResponse {
    const result: IngestResponse = { accepted: 0, late: 0, duplicate: 0, alerts: [] };
    for (const t of [...transfers].sort((a, b) => a.ts - b.ts)) {
      const { admission, opened } = this.#accept(t);
      result[admission]++;
      result.alerts.push(...opened);
    }
    return result;
  }

  decide(id: string, verdict: Verdict): boolean {
    return this.#label(id, verdict, "analyst");
  }

  control({ regime, ...rest }: ControlRequest): void {
    this.#control = { ...this.#control, ...rest };
    if (this.#sim !== null && regime !== undefined) this.#sim.regime = regime;
    if (this.#sim === null) this.#control.autoReview = false;
  }

  inject(typology: Typology): boolean {
    this.#sim?.inject(typology);
    return this.#sim !== null;
  }

  /** Highest score first. */
  alerts({ status, minScore, limit }: AlertQuery): AlertSummary[] {
    return this.#intel
      .alerts()
      .filter((a) => a.score >= minScore && (status === undefined || a.status === status))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  alert(id: string) {
    return this.#intel.alert(id);
  }

  stats(): Omit<Frame["stats"], "eventsPerSecond"> {
    const { graph, model } = this.#intel;
    const latency = this.#latency.slice(0, Math.min(this.#ingested, this.#latency.length)).sort();
    const quantile = (q: number) => latency[Math.floor(q * (latency.length - 1))] ?? 0;
    return {
      ingested: this.#ingested,
      late: this.#late,
      p50Micros: quantile(0.5),
      p99Micros: quantile(0.99),
      accounts: graph.nodes.size,
      transfers: graph.transfers,
      triangles: graph.triangles,
      transitivity: graph.transitivity,
      openAlerts: this.#intel.alerts().filter((a) => a.status === "open").length,
      labels: model.labels,
    };
  }

  frame(): Frame {
    const { graph, model, taint } = this.#intel;
    const alerts = this.#intel.alerts();
    const open = alerts.filter((a) => a.status === "open").sort((a, b) => b.score - a.score);
    const decided = alerts.filter((a) => a.status !== "open").sort((a, b) => b.updatedAt - a.updatedAt);
    const now = performance.now();
    this.#rate.push({ at: now, ingested: this.#ingested });
    while (this.#rate.length > 2 && now - this.#rate[0]!.at > 5_000) this.#rate.shift();
    const oldest = this.#rate[0]!;

    return {
      clock: this.#sim?.clock ?? graph.watermark,
      source: this.#config.SOURCE,
      control: { ...this.#control, regime: this.#sim?.regime ?? "baseline", throttled: this.#writer.saturated },
      stats: {
        ...this.stats(),
        eventsPerSecond: now > oldest.at ? ((this.#ingested - oldest.ingested) / (now - oldest.at)) * 1000 : 0,
      },
      store: this.#writer.status,
      alerts: [...open.slice(0, VIEW.alerts - 15), ...decided.slice(0, 15)],
      tape: this.#tape,
      graph: this.#subgraph([...open, ...decided], taint.seeds),
      model: {
        weights: FEATURES.map((feature, i) => ({
          feature,
          prior: PRIOR[feature],
          mean: model.mean[i]!,
          sd: model.sd(i),
        })),
        quality: this.#sim === null ? null : this.#evaluator.history,
      },
    };
  }

  /** The part of the window worth drawing: accounts named by alerts and the links among them. */
  #subgraph(alerts: ReturnType<Intelligence["alerts"]>, confirmed: ReadonlySet<string>): Frame["graph"] {
    const { graph } = this.#intel;
    const risk = this.#intel.accountRisk();
    const chosen = new Set<string>();
    const evidence = new Set<string>();
    for (const a of alerts) {
      if (a.status === "dismissed" || chosen.size + a.accounts.length > VIEW.nodes) continue;
      for (const id of a.accounts) if (graph.nodes.has(id)) chosen.add(id);
      for (const e of this.#intel.alert(a.id)!.evidence) evidence.add(`${e.src}>${e.dst}`);
    }
    const edges: Frame["graph"]["edges"] = [];
    for (const src of chosen) {
      for (const [dst, pair] of graph.nodes.get(src)!.out) {
        if (chosen.has(dst)) edges.push({ src, dst, volume: pair.volume, evidence: evidence.has(`${src}>${dst}`) });
      }
    }
    edges.sort((a, b) => +b.evidence - +a.evidence || b.volume - a.volume);
    return {
      nodes: [...chosen].map((id) => ({
        id,
        risk: risk.get(id) ?? 0,
        degree: graph.nodes.get(id)!.degree,
        confirmed: confirmed.has(id),
      })),
      edges: edges.slice(0, VIEW.edges),
    };
  }

  #tick(): void {
    const now = performance.now();
    const elapsed = Math.min(now - this.#lastTick, MAX_STEP_MS);
    this.#lastTick = now;
    if (this.#sim !== null && this.#control.running && !this.#writer.saturated) {
      for (const t of this.#sim.advance((elapsed / 1000) * this.#control.speed * MIN)) this.#accept(t);
      this.#consultOracle(this.#sim);
    }
    if (now - this.#lastMaintain >= MAINTAIN_MS) {
      this.#lastMaintain = now;
      this.#intel.maintain();
    }
  }

  #accept(t: Transfer): Ingested {
    const started = performance.now();
    const { admission, opened } = this.#intel.ingest(t);
    if (admission === "late") this.#late++;
    if (admission !== "accepted") return { admission, opened };
    this.#latency[this.#ingested++ % this.#latency.length] = (performance.now() - started) * 1000;
    this.#writer.transfer(t);
    this.#tape.unshift(t);
    if (this.#tape.length > VIEW.tape) this.#tape.pop();
    if (this.#sim !== null) {
      for (const id of opened) {
        const alert = this.#intel.alert(id)!;
        this.#evaluator.record(alert, this.#truth(this.#sim, id), this.#intel.model.labels);
      }
    }
    return { admission, opened };
  }

  #consultOracle(sim: Simulator): void {
    if (!this.#control.autoReview || sim.clock < this.#nextOracle) return;
    const target = this.#intel.mostInformative();
    if (target === null) return;
    this.#nextOracle = sim.clock + ORACLE_EVERY;
    this.#label(target.id, this.#truth(sim, target.id) ? "confirmed" : "dismissed", "oracle");
  }

  #truth(sim: Simulator, id: string): boolean {
    return isIllicit(this.#intel.alert(id)!, (t) => sim.scenarioOf(t));
  }

  #label(id: string, verdict: Verdict, reviewer: "analyst" | "oracle"): boolean {
    const record = this.#intel.decide(id, verdict, reviewer);
    if (record !== null) this.#writer.verdict(record);
    return record !== null;
  }
}
