import { z } from "zod";

const Env = z.object({
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().default(4000),
  SOURCE: z.enum(["simulator", "external"]).default("simulator"),
  GRAPH_STORE: z.enum(["janusgraph", "memory"]).default("janusgraph"),
  JANUSGRAPH_URL: z.url().default("ws://127.0.0.1:8182/gremlin"),
  /** JSON file overriding any of the detection settings. */
  SETTINGS_FILE: z.string().min(1).optional(),
  SEED: z.coerce.number().int().default(7),
  /** Label alerts automatically from the simulator's ground truth. */
  AUTO_REVIEW: z.stringbool().default(true),
  /** When set, every request except /healthz must carry it as a bearer token. */
  ENGINE_TOKEN: z.string().min(16).optional(),
});

export type Config = z.infer<typeof Env>;

/** Compose passes unset variables through as empty strings, so those count as unset. */
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config =>
  Env.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
