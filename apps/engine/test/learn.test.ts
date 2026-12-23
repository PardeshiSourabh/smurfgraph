import type { Feature } from "@graphanalysis/contract";
import { FEATURES } from "@graphanalysis/contract";
import { describe, expect, it } from "vitest";
import { averagePrecision } from "../src/learn/evaluator.ts";
import { OnlineModel, priorProbability } from "../src/learn/model.ts";
import { Rng } from "../src/sim/rng.ts";

const vec = (v: Partial<Record<Feature, number>>) => FEATURES.map((f) => ({ bias: 1, ...v })[f] ?? 0);

describe("OnlineModel", () => {
  it("starts at the prior, and labels pull it toward the evidence", () => {
    const m = new OnlineModel();
    const x = vec({ clustering: 1, is_fan_in: 1 });
    const before = m.predict(x).probability;
    expect(before > 0.5).toBe(priorProbability(x) > 0.5);
    for (let i = 0; i < 10; i++) m.learn(x, 1);
    expect(m.predict(x).probability).toBeGreaterThan(Math.max(0.6, before));
  });

  it("asks about unfamiliar evidence before evidence it has already seen", () => {
    const m = new OnlineModel();
    const familiar = vec({ is_cycle: 1, magnitude: 0.5 });
    for (let i = 0; i < 60; i++) m.learn(familiar, i % 2 ? 1 : 0);
    // Clustering has never been observed and has zero weight, so it adds uncertainty but no evidence.
    const unfamiliar = vec({ is_cycle: 1, magnitude: 0.5, clustering: 1 });
    expect(m.predict(unfamiliar).information).toBeGreaterThan(m.predict(familiar).information * 1.5);
  });

  it("recovers a separating rule the prior does not contain", () => {
    const rng = new Rng(5);
    const draw = () => vec({ clustering: rng.next(), hubness: rng.next(), velocity: rng.next() });
    const truth = (x: number[]) => x[FEATURES.indexOf("clustering")]! > x[FEATURES.indexOf("hubness")]!;
    const m = new OnlineModel();
    for (let i = 0; i < 400; i++) {
      const x = draw();
      m.learn(x, truth(x) ? 1 : 0);
    }
    const test = Array.from({ length: 300 }, draw);
    const right = test.filter((x) => m.predict(x).probability > 0.5 === truth(x)).length;
    expect(right / test.length).toBeGreaterThan(0.9);
  });

  it("stays finite and calibrated in range over a long stream with forgetting", () => {
    const rng = new Rng(9);
    const m = new OnlineModel();
    for (let i = 0; i < 20_000; i++) m.learn(vec({ is_cycle: 1, taint: rng.next() }), rng.next() < 0.3 ? 1 : 0);
    const { probability, information } = m.predict(vec({ is_cycle: 1, taint: 0.5 }));
    expect(probability).toBeGreaterThan(0.1);
    expect(probability).toBeLessThan(0.5);
    expect(information).toBeGreaterThanOrEqual(0);
    FEATURES.forEach((_, i) => expect(Number.isFinite(m.sd(i))).toBe(true));
  });
});

describe("averagePrecision", () => {
  const items = (...truth: number[]) => truth.map((t, i) => ({ score: 1 - i / 10, truth: t === 1 }));
  it("matches hand-computed values", () => {
    expect(averagePrecision(items(1, 1, 0, 0))).toBe(1);
    expect(averagePrecision(items(1, 0, 1))).toBeCloseTo((1 + 2 / 3) / 2);
    expect(averagePrecision(items(0, 0))).toBe(0);
  });
  it("gives an uninformative scorer the base rate, whatever the order", () => {
    const flat = [true, false, false, false].map((truth) => ({ score: 0.5, truth }));
    expect(averagePrecision(flat)).toBe(0.25);
    expect(averagePrecision(flat.reverse())).toBe(0.25);
  });
});
