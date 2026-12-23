import { readFileSync } from "node:fs";
import { z } from "zod";

const positive = z.number().positive();
const count = z.number().int().positive();

/**
 * Everything that depends on the network being watched rather than on the algorithm.
 * Override any subset with a JSON file named by SETTINGS_FILE. Amounts are integer
 * minor units, for example cents.
 */
export const Settings = z
  .object({
    /** How much recent history is held in memory and searched for patterns. */
    windowHours: positive.default(48),
    /** After a verdict, the same behaviour stays quiet for this long. */
    suppressHours: positive.default(12),
    /** Amounts just under a reporting threshold; counted by the "structuring" feature. */
    structuring: z.strictObject({ from: count.default(700_000), to: count.default(1_000_000) }).prefault({}),
    fan: z.strictObject({ windowMinutes: positive.default(180), counterparties: count.min(2).default(8) }).prefault({}),
    passThrough: z
      .strictObject({
        windowMinutes: positive.default(120),
        minAmount: count.default(50_000),
        minRatio: positive.default(0.85),
        maxRatio: positive.default(1.001),
      })
      .prefault({}),
    cycle: z
      .strictObject({
        windowMinutes: positive.default(1_440),
        minLength: count.min(3).default(3),
        maxLength: count.max(10).default(6),
        minHopRatio: positive.default(0.8),
        maxHopRatio: positive.default(1.25),
        /** Edges examined per transfer before giving up, so a hub cannot stall ingestion. */
        searchBudget: count.default(2_000),
      })
      .prefault({}),
  })
  .strict();
export type Settings = z.infer<typeof Settings>;

export const DEFAULTS: Settings = Settings.parse({});

export function loadSettings(file: string | undefined): Settings {
  return file === undefined ? DEFAULTS : Settings.parse(JSON.parse(readFileSync(file, "utf8")));
}
