import { z } from "zod";

/** Every payload that crosses a process boundary is declared here and nowhere else. */

export const PATTERNS = ["cycle", "fan_in", "fan_out", "pass_through"] as const;
export const Pattern = z.enum(PATTERNS);
export type Pattern = z.infer<typeof Pattern>;

export const FEATURES = [
  "bias",
  "structuring",
  "conservation",
  "velocity",
  "novelty",
  "magnitude",
  "uniformity",
  "clustering",
  "hubness",
  "taint",
  "is_cycle",
  "is_fan_in",
  "is_fan_out",
  "is_pass_through",
] as const;
export const Feature = z.enum(FEATURES);
export type Feature = z.infer<typeof Feature>;

export const TYPOLOGIES = ["round_trip", "smurfing", "dispersal", "mule_chain"] as const;
export const Typology = z.enum(TYPOLOGIES);
export type Typology = z.infer<typeof Typology>;

export const Regime = z.enum(["baseline", "evasive"]);
export type Regime = z.infer<typeof Regime>;

const AccountId = z.string().min(1).max(64);

/** `amount` is integer minor units (cents); `ts` is epoch milliseconds. */
export const Transfer = z.object({
  id: z.string().min(1).max(64),
  src: AccountId,
  dst: AccountId,
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  ts: z.number().int().nonnegative(),
});
export type Transfer = z.infer<typeof Transfer>;

export const Verdict = z.enum(["confirmed", "dismissed"]);
export type Verdict = z.infer<typeof Verdict>;

export const Reviewer = z.enum(["analyst", "oracle"]);
export type Reviewer = z.infer<typeof Reviewer>;

export const AlertStatus = z.enum(["open", "confirmed", "dismissed"]);
export type AlertStatus = z.infer<typeof AlertStatus>;

export const AlertSummary = z.object({
  id: z.string(),
  pattern: Pattern,
  focal: AccountId,
  accounts: z.array(AccountId),
  transferCount: z.number(),
  amount: z.number(),
  openedAt: z.number(),
  updatedAt: z.number(),
  /** Posterior probability of laundering under the learned model. */
  score: z.number(),
  /** Same evidence scored by the frozen hand-set prior. */
  priorScore: z.number(),
  /** BALD: expected information gained by labelling this alert (bits). */
  information: z.number(),
  status: AlertStatus,
  reviewer: Reviewer.nullable(),
});
export type AlertSummary = z.infer<typeof AlertSummary>;

export const Contribution = z.object({ feature: Feature, value: z.number(), logit: z.number() });
export type Contribution = z.infer<typeof Contribution>;

export const AlertDetail = AlertSummary.extend({
  evidence: z.array(Transfer),
  contributions: z.array(Contribution),
});
export type AlertDetail = z.infer<typeof AlertDetail>;

export const QualityPoint = z.object({
  labels: z.number(),
  alerts: z.number(),
  learned: z.number(),
  frozen: z.number(),
});
export type QualityPoint = z.infer<typeof QualityPoint>;

export const StoreStatus = z.object({
  backend: z.enum(["janusgraph", "memory"]),
  state: z.enum(["connecting", "up", "retrying"]),
  written: z.number(),
  pending: z.number(),
  error: z.string().nullable(),
});
export type StoreStatus = z.infer<typeof StoreStatus>;

export const Frame = z.object({
  clock: z.number(),
  source: z.enum(["simulator", "external"]),
  control: z.object({
    running: z.boolean(),
    /** Simulated minutes per wall-clock second. */
    speed: z.number(),
    autoReview: z.boolean(),
    regime: Regime,
    throttled: z.boolean(),
  }),
  stats: z.object({
    ingested: z.number(),
    late: z.number(),
    eventsPerSecond: z.number(),
    p50Micros: z.number(),
    p99Micros: z.number(),
    accounts: z.number(),
    transfers: z.number(),
    triangles: z.number(),
    transitivity: z.number(),
    openAlerts: z.number(),
    labels: z.number(),
  }),
  store: StoreStatus,
  alerts: z.array(AlertSummary),
  tape: z.array(Transfer),
  graph: z.object({
    nodes: z.array(z.object({ id: AccountId, risk: z.number(), degree: z.number(), confirmed: z.boolean() })),
    edges: z.array(z.object({ src: AccountId, dst: AccountId, volume: z.number(), evidence: z.boolean() })),
  }),
  model: z.object({
    weights: z.array(z.object({ feature: Feature, prior: z.number(), mean: z.number(), sd: z.number() })),
    /** Null when the source carries no ground truth. */
    quality: z.array(QualityPoint).nullable(),
  }),
});
export type Frame = z.infer<typeof Frame>;

export const TraceDirection = z.enum(["downstream", "upstream"]);
export type TraceDirection = z.infer<typeof TraceDirection>;

export const TraceQuery = z.object({
  direction: TraceDirection.default("downstream"),
  from: z.coerce.number().int().nonnegative(),
  hops: z.coerce.number().int().min(1).max(6).default(4),
  minAmount: z.coerce.number().int().nonnegative().default(50_000),
});
export type TraceQuery = z.infer<typeof TraceQuery>;

export const Trace = z.object({
  root: AccountId,
  direction: TraceDirection,
  backend: StoreStatus.shape.backend,
  millis: z.number(),
  truncated: z.boolean(),
  hops: z.array(z.object({ depth: z.number(), transfers: z.array(Transfer) })),
});
export type Trace = z.infer<typeof Trace>;

export const AlertQuery = z.object({
  status: AlertStatus.optional(),
  minScore: z.coerce.number().min(0).max(1).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type AlertQuery = z.infer<typeof AlertQuery>;

export const ControlRequest = z
  .object({
    running: z.boolean(),
    speed: z.number().min(1).max(240),
    autoReview: z.boolean(),
    regime: Regime,
  })
  .partial()
  .strict();
export type ControlRequest = z.infer<typeof ControlRequest>;

export const InjectRequest = z.object({ typology: Typology }).strict();
export type InjectRequest = z.infer<typeof InjectRequest>;

export const VerdictRequest = z.object({ verdict: Verdict }).strict();
export type VerdictRequest = z.infer<typeof VerdictRequest>;

export const IngestRequest = z.object({ transfers: z.array(Transfer).min(1).max(1000) }).strict();
export type IngestRequest = z.infer<typeof IngestRequest>;

export const IngestResponse = z.object({
  accepted: z.number(),
  /** Older than the newest transfer already seen, so refused. */
  late: z.number(),
  /** Already in the window, so ignored. This is what makes a retry safe. */
  duplicate: z.number(),
  /** Alerts opened by this batch. */
  alerts: z.array(z.string()),
});
export type IngestResponse = z.infer<typeof IngestResponse>;
