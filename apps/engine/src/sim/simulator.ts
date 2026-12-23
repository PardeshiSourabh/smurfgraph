import type { Regime, Transfer, Typology } from "@graphanalysis/contract";
import { TYPOLOGIES } from "@graphanalysis/contract";
import { Rng } from "./rng.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;

const POPULATION = { person: 1000, merchant: 120, business: 60, platform: 12 };
const COMMUNITY = 25;
const MULES = 48;
/** Far more illicit transfers than any window holds, so live evidence always keeps its truth. */
const LEDGER_CAPACITY = 50_000;

/** Mean minutes between background transfers, and between scheduled scenarios. */
const BACKGROUND_EVERY = 0.5;
const BENIGN_EVERY = 22;
const ILLICIT_EVERY = 75;

const BENIGN = ["payroll", "escrow", "shared_expenses", "fundraiser", "property_purchase"] as const;
type Benign = (typeof BENIGN)[number];

type Pending = Transfer & { scenario: string | null };

/** How launderers behave. `evasive` moves amounts below the band the prior rules watch and slows down. */
const TACTICS = {
  baseline: { smurf: [7_200, 9_900], hop: [5, 40], skim: [0.01, 0.05], collect: 3 * HOUR },
  evasive: { smurf: [2_100, 4_800], hop: [35, 110], skim: [0.04, 0.12], collect: 3 * HOUR },
} as const satisfies Record<Regime, unknown>;

/**
 * Synthetic payment network. Laundering typologies are mixed with benign flows of
 * the same shape (payroll fans out, escrow passes through, friends settle in circles),
 * so topology alone does not separate the classes.
 *
 * Ground truth lives in a private ledger and never appears on an emitted transfer.
 */
export class Simulator {
  regime: Regime = "baseline";
  injected = 0;
  readonly #rng: Rng;
  readonly #queue = new Heap();
  readonly #illicit = new Map<string, string>();
  readonly #prefix: string;
  readonly #persons = ids("P", POPULATION.person);
  readonly #merchants = ids("M", POPULATION.merchant);
  readonly #businesses = ids("B", POPULATION.business);
  readonly #platforms = ids("X", POPULATION.platform);
  readonly #mules: string[];
  #clock: number;
  #seq = 0;
  #scenarioSeq = 0;
  #nextBackground: number;
  #nextBenign: number;
  #nextIllicit: number;

  constructor(seed: number, start: number) {
    this.#rng = new Rng(seed);
    this.#clock = start;
    this.#prefix = start.toString(36);
    // Drawn first, so the ring is stable for a given seed across restarts.
    this.#mules = this.#rng.sample(this.#persons, MULES);
    this.#nextBackground = start;
    this.#nextBenign = start + this.#rng.exp(BENIGN_EVERY) * MIN;
    this.#nextIllicit = start + this.#rng.exp(ILLICIT_EVERY) * MIN;
  }

  get clock(): number {
    return this.#clock;
  }

  /** Scenario id behind a transfer, or undefined when it is legitimate. */
  scenarioOf(transferId: string): string | undefined {
    return this.#illicit.get(transferId);
  }

  inject(typology: Typology): void {
    this.#launder(typology, this.#clock);
  }

  /** Emits every transfer in (clock, clock + ms], in timestamp order. */
  advance(ms: number): Transfer[] {
    const until = this.#clock + ms;
    const out: Transfer[] = [];
    for (;;) {
      const at = Math.min(this.#nextBackground, this.#nextBenign, this.#nextIllicit, this.#queue.peek()?.ts ?? Infinity);
      if (at > until) break;
      if (at === this.#queue.peek()?.ts) {
        const { scenario, ...transfer } = this.#queue.pop()!;
        if (scenario !== null) this.#remember(transfer.id, scenario);
        out.push(transfer);
      } else if (at === this.#nextBackground) {
        this.#background(at);
        this.#nextBackground = at + this.#rng.exp(BACKGROUND_EVERY) * MIN;
      } else if (at === this.#nextBenign) {
        this.#benign(this.#rng.pick(BENIGN), at);
        this.#nextBenign = at + this.#rng.exp(BENIGN_EVERY) * MIN;
      } else {
        this.#launder(this.#rng.pick(TYPOLOGIES), at);
        this.#nextIllicit = at + this.#rng.exp(ILLICIT_EVERY) * MIN;
      }
    }
    this.#clock = until;
    return out;
  }

  #remember(transferId: string, scenario: string): void {
    this.#illicit.set(transferId, scenario);
    if (this.#illicit.size <= LEDGER_CAPACITY) return;
    for (const oldest of this.#illicit.keys()) {
      this.#illicit.delete(oldest);
      return;
    }
  }

  #emit(src: string, dst: string, dollars: number, ts: number, scenario: string | null = null): void {
    if (src === dst) return;
    const id = `${this.#prefix}-${(this.#seq++).toString(36)}`;
    this.#queue.push({ id, src, dst, amount: Math.max(1, Math.round(dollars * 100)), ts: Math.round(ts), scenario });
  }

  #friends(person: string): string[] {
    const i = Number(person.slice(1));
    const base = i - (i % COMMUNITY);
    return this.#persons.slice(base, base + COMMUNITY).filter((p) => p !== person);
  }

  #background(ts: number): void {
    const r = this.#rng;
    const roll = r.next();
    if (roll < 0.62) {
      // Squaring a uniform draw concentrates traffic on low-index merchants.
      const merchant = this.#merchants[Math.floor(r.next() ** 2 * this.#merchants.length)]!;
      this.#emit(r.pick(this.#persons), merchant, r.lognormal(42, 0.9), ts);
    } else if (roll < 0.88) {
      const p = r.pick(this.#persons);
      this.#emit(p, r.next() < 0.9 ? r.pick(this.#friends(p)) : r.pick(this.#persons), r.lognormal(65, 1), ts);
    } else if (roll < 0.97) {
      this.#emit(r.pick(this.#businesses), r.pick(this.#businesses), r.lognormal(4_200, 0.9), ts);
    } else {
      this.#emit(r.pick(this.#merchants), r.pick(this.#businesses), r.lognormal(6_500, 0.6), ts);
    }
  }

  #benign(kind: Benign, ts: number): void {
    const r = this.#rng;
    switch (kind) {
      case "payroll": {
        const employer = r.pick(this.#businesses);
        const base = r.range(1_800, 6_500);
        for (const p of r.sample(this.#persons, r.int(8, 22))) {
          this.#emit(employer, p, base * r.range(0.7, 1.4), ts + r.range(0, 20) * MIN);
        }
        return;
      }
      case "escrow": {
        const platform = r.pick(this.#platforms);
        const amount = r.lognormal(2_600, 0.8);
        this.#emit(r.pick(this.#persons), platform, amount, ts);
        this.#emit(platform, r.pick([...this.#merchants, ...this.#persons]), amount * 0.96, ts + r.range(4, 90) * MIN);
        return;
      }
      case "shared_expenses": {
        const p = r.pick(this.#persons);
        const ring = [p, ...r.sample(this.#friends(p), r.int(2, 3))];
        const amount = r.lognormal(120, 0.6);
        let at = ts;
        ring.forEach((from, i) => {
          this.#emit(from, ring[(i + 1) % ring.length]!, amount * r.range(0.92, 1.05), at);
          at += r.range(10, 180) * MIN;
        });
        return;
      }
      case "fundraiser": {
        const host = r.pick(this.#persons);
        for (const p of r.sample(this.#persons, r.int(9, 20))) {
          this.#emit(p, host, r.lognormal(90, 0.9), ts + r.range(0, 170) * MIN);
        }
        return;
      }
      case "property_purchase": {
        const buyer = r.pick(this.#persons);
        const amount = r.lognormal(38_000, 0.5);
        this.#emit(r.pick(this.#businesses), buyer, amount, ts);
        this.#emit(buyer, r.pick(this.#businesses), amount * r.range(0.93, 1), ts + r.range(20, 115) * MIN);
        return;
      }
    }
  }

  #launder(kind: Typology, ts: number): void {
    const r = this.#rng;
    const t = TACTICS[this.regime];
    const id = `${kind}-${this.#scenarioSeq++}`;
    this.injected++;
    const skim = () => 1 - r.range(t.skim[0], t.skim[1]);
    const hop = () => r.range(t.hop[0], t.hop[1]) * MIN;
    switch (kind) {
      case "round_trip": {
        const ring = r.sample(this.#mules, r.int(3, 6));
        let amount = r.range(9_000, 70_000);
        let at = ts;
        ring.forEach((from, i) => {
          this.#emit(from, ring[(i + 1) % ring.length]!, amount, at, id);
          amount *= skim();
          at += hop();
        });
        return;
      }
      case "smurfing": {
        const [collector, exit] = r.sample(this.#mules, 2) as [string, string];
        // Smurfs are recruited from the general population; only the collector is a known mule.
        const smurfs = r.sample(this.#persons, r.int(9, 16)).filter((s) => s !== collector);
        let total = 0;
        for (const s of smurfs) {
          const amount = r.range(t.smurf[0], t.smurf[1]);
          total += amount;
          this.#emit(s, collector, amount, ts + r.range(0, 0.8) * t.collect, id);
        }
        this.#emit(collector, exit, total * skim(), ts + t.collect, id);
        return;
      }
      case "dispersal": {
        const [source, hub] = r.sample(this.#mules, 2) as [string, string];
        const targets = r.sample(this.#persons, r.int(9, 16)).filter((x) => x !== hub);
        const amounts = targets.map(() => r.range(t.smurf[0], t.smurf[1]));
        this.#emit(source, hub, amounts.reduce((a, b) => a + b, 0) / skim(), ts, id);
        const start = ts + hop();
        targets.forEach((x, i) => this.#emit(hub, x, amounts[i]!, start + r.range(0, 60) * MIN, id));
        return;
      }
      case "mule_chain": {
        const chain = r.sample(this.#mules, r.int(4, 7));
        let amount = r.range(6_000, 45_000);
        let at = ts;
        for (let i = 0; i + 1 < chain.length; i++) {
          this.#emit(chain[i]!, chain[i + 1]!, amount, at, id);
          amount *= skim();
          at += hop();
        }
        return;
      }
    }
  }
}

function ids(prefix: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(4, "0")}`);
}

class Heap {
  readonly #a: Pending[] = [];

  peek(): Pending | undefined {
    return this.#a[0];
  }
  push(x: Pending): void {
    const a = this.#a;
    let i = a.push(x) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]!.ts <= a[i]!.ts) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): Pending | undefined {
    const a = this.#a;
    const top = a[0];
    const last = a.pop();
    if (last !== undefined && a.length > 0) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]!.ts < a[m]!.ts) m = l;
        if (r < a.length && a[r]!.ts < a[m]!.ts) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}
