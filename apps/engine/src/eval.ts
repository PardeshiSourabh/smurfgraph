/**
 * Offline benchmark: `npm run eval -- [seeds] [days] [firstSeed] [labelsPerDay]`.
 *
 * Every policy sees the same event stream, with launderers changing tactics halfway.
 * Set SERIES=file.json to also write daily precision, which docs/visuals/build.mjs draws.
 * Scores are prequential: an alert is scored when it opens, before it can be labelled.
 */
import { writeFileSync } from "node:fs";
import type { AlertDetail, Regime } from "@graphanalysis/contract";
import { Intelligence } from "./intelligence.ts";
import { averagePrecision, isIllicit } from "./learn/evaluator.ts";
import type { Outcome } from "./learn/evaluator.ts";
import { DEFAULTS } from "./settings.ts";
import { Rng } from "./sim/rng.ts";
import { Simulator } from "./sim/simulator.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** Matches the live engine: one maintenance pass per second at 30 simulated minutes per second. */
const STEP = 30 * MIN;
const START = Date.UTC(2026, 0, 1);

type Policy = "none" | "random" | "active";
type Row = Outcome & { regime: Regime; day: number };

const seeds = Number(process.argv[2] ?? 5);
const days = Number(process.argv[3] ?? 30);
const firstSeed = Number(process.argv[4] ?? 1);
/** 16/day is the live engine's review budget. */
const labelsPerDay = Number(process.argv[5] ?? 16);

function run(seed: number, policy: Policy) {
  const sim = new Simulator(seed, START);
  const rng = new Rng(seed ^ 0x9e3779b9);
  const intel = new Intelligence(DEFAULTS);
  const rows: Row[] = [];
  const caught = new Set<string>();
  const truth = (a: AlertDetail) => isIllicit(a, (t) => sim.scenarioOf(t));
  let events = 0;
  let nextLabel = START;
  let busy = 0;

  while (sim.clock < START + days * DAY) {
    if (sim.clock >= START + (days * DAY) / 2) sim.regime = "evasive";
    const batch = sim.advance(STEP);
    const started = performance.now();
    const opened = batch.flatMap((t) => intel.ingest(t).opened);
    intel.maintain();
    busy += performance.now() - started;
    events += batch.length;
    for (const id of opened) {
      const a = intel.alert(id)!;
      rows.push({ learned: a.score, frozen: a.priorScore, truth: truth(a), regime: sim.regime, day: (sim.clock - START) / DAY });
      for (const e of a.evidence) {
        const s = sim.scenarioOf(e.id);
        if (s !== undefined) caught.add(s);
      }
    }
    if (policy === "none" || sim.clock < nextLabel) continue;
    const open = intel.alerts().filter((a) => a.status === "open");
    const target = policy === "active" ? intel.mostInformative() : open.length > 0 ? rng.pick(open) : null;
    if (target === null) continue;
    nextLabel = sim.clock + DAY / labelsPerDay;
    intel.decide(target.id, truth(intel.alert(target.id)!) ? "confirmed" : "dismissed", "oracle");
  }
  return { rows, events, busy, labels: intel.model.labels, recall: caught.size / sim.injected };
}

const ap = (rows: Row[], key: "learned" | "frozen") =>
  averagePrecision(rows.map((r) => ({ score: r[key], truth: r.truth })));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const cell = (xs: number[]) => {
  const m = mean(xs);
  const sd = Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
  return `${m.toFixed(3)} ±${sd.toFixed(3)}`;
};

/** Mean over seeds of the average precision in a trailing three-day window. */
const daily = (runs: { rows: Row[] }[]) =>
  Array.from({ length: days - 2 }, (_, i) => {
    const end = i + 3;
    return mean(runs.map((r) => ap(r.rows.filter((x) => x.day > end - 3 && x.day <= end), "learned")));
  });

const series: Record<string, number[]> = {};
const table: Record<string, Record<string, string>> = {};
for (const policy of ["none", "random", "active"] as const) {
  const runs = Array.from({ length: seeds }, (_, i) => run(firstSeed + i, policy));
  const per = (regime: Regime) => runs.map((r) => ap(r.rows.filter((x) => x.regime === regime), "learned"));
  table[policy === "none" ? "hand-set weights, no labels" : `learned, ${policy} labels`] = {
    "AP baseline tactics": cell(per("baseline")),
    "AP evasive tactics": cell(per("evasive")),
    "labels/run": mean(runs.map((r) => r.labels)).toFixed(0),
  };
  series[policy] = daily(runs);
  if (policy !== "active") continue;
  // Same labels feed the taint feature here, so this isolates what adapting the weights adds.
  const frozen = (regime: Regime) => runs.map((r) => ap(r.rows.filter((x) => x.regime === regime), "frozen"));
  table["hand-set weights, active labels feed taint only"] = {
    "AP baseline tactics": cell(frozen("baseline")),
    "AP evasive tactics": cell(frozen("evasive")),
    "labels/run": mean(runs.map((r) => r.labels)).toFixed(0),
  };
  console.log(`${seeds} seeds x ${days} simulated days, ${labelsPerDay} labels/day`);
  console.log(`events/run          ${mean(runs.map((r) => r.events)).toFixed(0)}`);
  console.log(`alerts/run          ${mean(runs.map((r) => r.rows.length)).toFixed(0)}`);
  console.log(`illicit share       ${cell(runs.map((r) => mean(r.rows.map((x) => +x.truth))))}`);
  console.log(`scenarios surfaced  ${cell(runs.map((r) => r.recall))}`);
  console.log(`hot path            ${(mean(runs.map((r) => r.events / r.busy)) * 1000).toFixed(0)} events/s, one core`);
}
console.table(table);
if (process.env.SERIES) writeFileSync(process.env.SERIES, JSON.stringify({ seeds, days, labelsPerDay, series }));
