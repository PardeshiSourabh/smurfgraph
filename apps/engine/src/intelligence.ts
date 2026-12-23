import type { AlertDetail, AlertStatus, AlertSummary, Pattern, Reviewer, Transfer, Verdict } from "@graphanalysis/contract";
import { FEATURES } from "@graphanalysis/contract";
import { detect } from "./detect/detectors.ts";
import type { Candidate } from "./detect/detectors.ts";
import { accountsOf, features } from "./detect/features.ts";
import { Taint } from "./graph/taint.ts";
import type { Admission } from "./graph/window.ts";
import { WindowGraph } from "./graph/window.ts";
import { OnlineModel, priorProbability } from "./learn/model.ts";
import type { Settings } from "./settings.ts";
import type { VerdictRecord } from "./store/store.ts";

const HOUR = 3_600_000;
const TAINT = FEATURES.indexOf("taint");

export type Ingested = { admission: Admission; opened: string[] };

type Alert = Candidate & {
  id: string;
  accounts: string[];
  x: number[];
  openedAt: number;
  updatedAt: number;
  score: number;
  priorScore: number;
  information: number;
  status: AlertStatus;
  reviewer: Reviewer | null;
};

/** Owns the hot path: window graph, detection, scoring and learning. Pure in-memory, no I/O. */
export class Intelligence {
  readonly graph: WindowGraph;
  readonly model = new OnlineModel();
  readonly taint = new Taint();
  readonly #alerts = new Map<string, Alert>();
  readonly #latestByKey = new Map<string, Alert>();
  /** When each behaviour was last decided, including before a restart. */
  readonly #decidedAt = new Map<string, number>();
  readonly #settings: Settings;
  readonly #idPrefix: string;
  #seq = 0;

  constructor(settings: Settings, idPrefix = "A") {
    this.graph = new WindowGraph(settings.windowHours * HOUR);
    this.#settings = settings;
    this.#idPrefix = idPrefix;
  }

  ingest(t: Transfer): Ingested {
    const admission = this.graph.add(t);
    const opened: string[] = [];
    if (admission !== "accepted") return { admission, opened };
    for (const candidate of detect(this.graph, t, this.#settings)) {
      const id = this.#propose(candidate, t.ts);
      if (id !== null) opened.push(id);
    }
    return { admission, opened };
  }

  /** Periodic work that need not run per event. */
  maintain(): void {
    this.taint.refresh(this.graph);
    const horizon = this.graph.watermark - this.graph.spanMs;
    for (const [key, at] of this.#decidedAt) if (!this.#suppressed(at)) this.#decidedAt.delete(key);
    for (const a of this.#alerts.values()) {
      if (a.updatedAt >= horizon) continue;
      this.#alerts.delete(a.id);
      if (this.#latestByKey.get(a.key) === a) this.#latestByKey.delete(a.key);
    }
    this.#rescore();
  }

  /** Applies a label, then immediately rescores every open alert under the new posterior. */
  decide(id: string, verdict: Verdict, reviewer: Reviewer): VerdictRecord | null {
    const a = this.#alerts.get(id);
    if (a === undefined || a.status !== "open") return null;
    a.status = verdict;
    a.reviewer = reviewer;
    const record: VerdictRecord = {
      id: a.id,
      key: a.key,
      pattern: a.pattern,
      verdict,
      reviewer,
      decidedAt: this.graph.watermark,
      implicated: implicated(a),
      features: Object.fromEntries(FEATURES.map((f, i) => [f, a.x[i]!])),
    };
    this.replay(record);
    this.taint.refresh(this.graph);
    this.#rescore();
    return record;
  }

  /** The model is a fold over the verdict log, so a restart rebuilds it by replaying the store. */
  replay(r: VerdictRecord): void {
    this.model.learn(
      FEATURES.map((f) => r.features[f] ?? 0),
      r.verdict === "confirmed" ? 1 : 0,
    );
    this.#decidedAt.set(r.key, r.decidedAt);
    if (r.verdict === "confirmed") for (const id of r.implicated) this.taint.seeds.add(id);
  }

  /** The open alert whose label is expected to teach the model the most. */
  mostInformative(): AlertSummary | null {
    let best: Alert | null = null;
    for (const a of this.#alerts.values()) {
      if (a.status === "open" && (best === null || a.information > best.information)) best = a;
    }
    return best && summarise(best);
  }

  alerts(): AlertSummary[] {
    return [...this.#alerts.values()].map(summarise);
  }

  alert(id: string): AlertDetail | null {
    const a = this.#alerts.get(id);
    if (a === undefined) return null;
    return {
      ...summarise(a),
      evidence: a.evidence,
      contributions: FEATURES.map((feature, i) => ({
        feature,
        value: a.x[i]!,
        logit: a.x[i]! * this.model.mean[i]!,
      })),
    };
  }

  /** Highest score among live alerts implicating each account. */
  accountRisk(): Map<string, number> {
    const risk = new Map<string, number>();
    for (const a of this.#alerts.values()) {
      if (a.status === "dismissed") continue;
      const score = a.status === "confirmed" ? 1 : a.score;
      for (const id of implicated(a)) risk.set(id, Math.max(score, risk.get(id) ?? 0));
    }
    return risk;
  }

  #propose(c: Candidate, now: number): string | null {
    const known = this.#latestByKey.get(c.key);
    const x = features(c, this.graph, this.#taintOf, this.#settings);
    const { probability, information } = this.model.predict(x);
    const scored = { ...c, accounts: accountsOf(c), x, score: probability, information, priorScore: priorProbability(x) };

    if (known?.status === "open") {
      // Merge into the open alert when the evidence grew, or when it is stronger than what is held.
      const held = new Set(c.evidence.map((e) => e.id));
      if (known.evidence.every((e) => held.has(e.id)) || probability > known.score) {
        Object.assign(known, scored, { updatedAt: now });
      }
      return null;
    }
    const decidedAt = this.#decidedAt.get(c.key);
    if (decidedAt !== undefined && this.#suppressed(decidedAt)) return null;

    const alert: Alert = {
      ...scored,
      id: `${this.#idPrefix}-${(++this.#seq).toString().padStart(4, "0")}`,
      openedAt: now,
      updatedAt: now,
      status: "open",
      reviewer: null,
    };
    this.#alerts.set(alert.id, alert);
    this.#latestByKey.set(alert.key, alert);
    return alert.id;
  }

  #suppressed(decidedAt: number): boolean {
    return this.graph.watermark - decidedAt < this.#settings.suppressHours * HOUR;
  }

  #rescore(): void {
    for (const a of this.#alerts.values()) {
      if (a.status !== "open") continue;
      a.x[TAINT] = Math.max(...a.accounts.map(this.#taintOf));
      const p = this.model.predict(a.x);
      a.score = p.probability;
      a.information = p.information;
      a.priorScore = priorProbability(a.x);
    }
  }

  readonly #taintOf = (id: string): number => this.taint.of(this.graph, id);
}

/** Fan counterparties may be unwitting; only conduits and hubs are held responsible. */
function implicated(a: { pattern: Pattern; focal: string; accounts: string[] }): string[] {
  return a.pattern === "fan_in" || a.pattern === "fan_out" ? [a.focal] : a.accounts;
}

function summarise(a: Alert): AlertSummary {
  return {
    id: a.id,
    pattern: a.pattern,
    focal: a.focal,
    accounts: a.accounts,
    transferCount: a.evidence.length,
    amount: a.evidence.reduce((s, e) => s + e.amount, 0),
    openedAt: a.openedAt,
    updatedAt: a.updatedAt,
    score: a.score,
    priorScore: a.priorScore,
    information: a.information,
    status: a.status,
    reviewer: a.reviewer,
  };
}
