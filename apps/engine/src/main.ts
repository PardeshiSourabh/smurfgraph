import { loadConfig } from "./config.ts";
import { Runtime } from "./runtime.ts";
import { buildServer } from "./server.ts";
import { loadSettings } from "./settings.ts";
import { JanusGraphStore } from "./store/janusgraph.ts";
import { MemoryStore } from "./store/memory.ts";
import { Writer } from "./store/writer.ts";

const config = loadConfig();
const settings = loadSettings(config.SETTINGS_FILE);
const store = config.GRAPH_STORE === "memory" ? new MemoryStore() : new JanusGraphStore(config.JANUSGRAPH_URL);
const writer = new Writer(store);

console.log(`engine: waiting for ${store.backend}`);
const recovery = await writer.start();
console.log(`engine: recovered ${recovery.verdicts.length} verdicts`);

const runtime = new Runtime(config, settings, writer, recovery);
// The simulator keeps its ground truth in memory, so history from an earlier run could not be
// labelled correctly. Only external feeds resume mid-window.
if (config.SOURCE === "external" && recovery.lastTs > 0) {
  for await (const transfers of store.since(recovery.lastTs - settings.windowHours * 3_600_000, recovery.lastTs)) {
    runtime.restore(transfers);
  }
  console.log(`engine: window restored with ${runtime.stats().transfers} transfers`);
}
const app = buildServer(config, runtime, store, writer);
await app.listen({ host: config.HOST, port: config.PORT });
runtime.start();
console.log(`engine: listening on ${config.HOST}:${config.PORT}, source=${config.SOURCE}`);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (stopping) process.exit(1);
    stopping = true;
    runtime.stop();
    await app.close();
    await writer.stop();
    process.exit(0);
  });
}
