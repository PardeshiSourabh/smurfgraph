import type { Feature, Pattern, Typology } from "@graphanalysis/contract";

const compactUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const fullUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const time = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
const dateTime = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export const usd = (cents: number) => fullUsd.format(cents / 100);
export const usdShort = (cents: number) => compactUsd.format(cents / 100);
export const count = (n: number) => integer.format(n);
export const percent = (p: number) => `${Math.round(p * 100)}%`;
export const clock = (ts: number) => time.format(ts);
export const stamp = (ts: number) => dateTime.format(ts);

export const PATTERN = {
  cycle: "Cycle",
  fan_in: "Fan-in",
  fan_out: "Fan-out",
  pass_through: "Pass-through",
} satisfies Record<Pattern, string>;

export const TYPOLOGY = {
  round_trip: "Round trip",
  smurfing: "Smurfing",
  dispersal: "Dispersal",
  mule_chain: "Mule chain",
} satisfies Record<Typology, string>;

export const FEATURE = {
  bias: "Base rate",
  structuring: "Just under $10k",
  conservation: "Value passed on",
  velocity: "Speed",
  novelty: "New counterparties",
  magnitude: "Total amount",
  uniformity: "Equal amounts",
  clustering: "Clustering",
  hubness: "Hub size",
  taint: "Near confirmed",
  is_cycle: "Is a cycle",
  is_fan_in: "Is a fan-in",
  is_fan_out: "Is a fan-out",
  is_pass_through: "Is a pass-through",
} satisfies Record<Feature, string>;
