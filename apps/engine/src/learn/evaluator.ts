import type { AlertDetail, QualityPoint } from "@graphanalysis/contract";

export type Outcome = { learned: number; frozen: number; truth: boolean };

const WINDOW = 300;
const MIN_SAMPLES = 40;
const SAMPLE_EVERY = 10;
const HISTORY = 160;

/**
 * Prequential (test-then-train) evaluation: each alert is scored once, at the moment it
 * opens and before anyone can label it. Only available when the source knows the truth.
 */
export class Evaluator {
  readonly outcomes: Outcome[] = [];
  readonly history: QualityPoint[] = [];
  #seen = 0;

  record(alert: AlertDetail, truth: boolean, labels: number): void {
    this.outcomes.push({ learned: alert.score, frozen: alert.priorScore, truth });
    if (this.outcomes.length > WINDOW) this.outcomes.shift();
    if (++this.#seen < MIN_SAMPLES || this.#seen % SAMPLE_EVERY !== 0) return;
    this.history.push({
      labels,
      alerts: this.#seen,
      learned: averagePrecision(this.outcomes.map((o) => ({ score: o.learned, truth: o.truth }))),
      frozen: averagePrecision(this.outcomes.map((o) => ({ score: o.frozen, truth: o.truth }))),
    });
    if (this.history.length > HISTORY) this.history.shift();
  }
}

/** An alert is truly illicit when most of its evidence belongs to a laundering scenario. */
export function isIllicit(alert: AlertDetail, scenarioOf: (transferId: string) => string | undefined): boolean {
  const hits = alert.evidence.filter((e) => scenarioOf(e.id) !== undefined).length;
  return hits * 2 >= alert.evidence.length;
}

/** Area under the precision-recall curve, step interpolation. Threshold-free and robust to class imbalance. */
export function averagePrecision(items: { score: number; truth: boolean }[]): number {
  const positives = items.filter((i) => i.truth).length;
  if (positives === 0) return 0;
  const ranked = [...items].sort((a, b) => b.score - a.score);
  let sum = 0;
  let hits = 0;
  for (let i = 0; i < ranked.length; ) {
    // Tied scores share one threshold, so they are consumed as a block.
    let j = i;
    let blockHits = 0;
    while (j < ranked.length && ranked[j]!.score === ranked[i]!.score) if (ranked[j++]!.truth) blockHits++;
    hits += blockHits;
    sum += blockHits * (hits / j);
    i = j;
  }
  return sum / positives;
}
