import type { Feature } from "@graphanalysis/contract";
import { FEATURES } from "@graphanalysis/contract";

/**
 * Hand-set starting point: what a rules analyst would write before seeing any labels.
 * It doubles as the frozen baseline that the learned model is measured against.
 */
export const PRIOR: Record<Feature, number> = {
  bias: -4,
  structuring: 2.5,
  conservation: 1.2,
  velocity: 0.8,
  novelty: 0.8,
  magnitude: 2,
  uniformity: 0.5,
  clustering: 0,
  hubness: -0.8,
  taint: 1.5,
  is_cycle: 1,
  is_fan_in: 0,
  is_fan_out: 0,
  is_pass_through: 0,
};

const PRIOR_VARIANCE = 0.25;
/** Per-label evidence decay. Keeps an effective memory of ~1/(1-λ) labels so tactics can drift. */
const FORGETTING = 0.98;
const MAX_VARIANCE = 2 * PRIOR_VARIANCE;

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export type Posterior = { probability: number; information: number };

/**
 * Bayesian logistic regression with a full-covariance Gaussian posterior, updated one
 * label at a time by a Laplace (extended-Kalman) step. The covariance is what makes
 * active learning possible: it separates "ambiguous evidence" from "never seen this".
 */
export class OnlineModel {
  readonly #d = FEATURES.length;
  readonly #w = FEATURES.map((f) => PRIOR[f]);
  readonly #cov: number[][] = Array.from({ length: this.#d }, (_, i) =>
    Array.from({ length: this.#d }, (_, j) => (i === j ? PRIOR_VARIANCE : 0)),
  );
  labels = 0;

  get mean(): readonly number[] {
    return this.#w;
  }
  sd(i: number): number {
    return Math.sqrt(this.#cov[i]![i]!);
  }

  predict(x: readonly number[]): Posterior {
    const mu = dot(this.#w, x);
    const variance = Math.max(0, dot(x, this.#times(x)));
    return {
      // MacKay's approximation to the logistic-Gaussian integral.
      probability: sigmoid(mu / Math.sqrt(1 + (Math.PI * variance) / 8)),
      information: bald(mu * Math.sqrt(Math.PI / 8), (variance * Math.PI) / 8),
    };
  }

  learn(x: readonly number[], label: 0 | 1): void {
    // Capping rescales rows and columns together, which keeps the matrix positive definite.
    const scale = this.#cov.map((row, i) => Math.min(Math.sqrt(1 / FORGETTING), Math.sqrt(MAX_VARIANCE / row[i]!)));
    this.#updateCovariance((v, i, j) => v * scale[i]! * scale[j]!);
    const p = sigmoid(dot(this.#w, x));
    const h = Math.max(p * (1 - p), 1e-3);
    const sx = this.#times(x);
    const gain = 1 / (1 / h + dot(x, sx));
    this.#updateCovariance((v, i, j) => v - gain * sx[i]! * sx[j]!);
    const step = this.#times(x);
    for (let i = 0; i < this.#d; i++) this.#w[i]! += step[i]! * (label - p);
    this.labels++;
  }

  /**
   * Computes one triangle and mirrors it. Rounding each half separately would leave an
   * antisymmetric residue that no label corrects and that forgetting inflates without bound.
   */
  #updateCovariance(f: (value: number, i: number, j: number) => number): void {
    for (let i = 0; i < this.#d; i++) {
      for (let j = i; j < this.#d; j++) this.#cov[i]![j] = this.#cov[j]![i] = f(this.#cov[i]![j]!, i, j);
    }
  }

  #times(x: readonly number[]): number[] {
    return this.#cov.map((row) => dot(row, x));
  }
}

export function priorProbability(x: readonly number[]): number {
  return sigmoid(FEATURES.reduce((s, f, i) => s + PRIOR[f] * x[i]!, 0));
}

function dot(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

const entropy = (p: number) => (p <= 0 || p >= 1 ? 0 : -p * Math.log2(p) - (1 - p) * Math.log2(1 - p));

/** Standard normal CDF, Abramowitz & Stegun 7.1.26. */
function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Mutual information between label and weights under a probit link (Houlsby et al., 2011). */
function bald(mu: number, variance: number): number {
  const c2 = (Math.PI * Math.LN2) / 2;
  const total = entropy(phi(mu / Math.sqrt(1 + variance)));
  const expected = (Math.sqrt(c2) / Math.sqrt(variance + c2)) * Math.exp(-(mu * mu) / (2 * (variance + c2)));
  return Math.max(0, total - expected);
}
