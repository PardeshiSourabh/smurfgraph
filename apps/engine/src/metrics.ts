import type { StoreStatus } from "@graphanalysis/contract";
import type { Runtime } from "./runtime.ts";

/** Prometheus text exposition. */
export function metrics(stats: ReturnType<Runtime["stats"]>, store: StoreStatus): string {
  const rows: [name: string, type: "counter" | "gauge", help: string, value: number][] = [
    ["transfers_ingested_total", "counter", "Transfers accepted into the window", stats.ingested],
    ["transfers_late_total", "counter", "Transfers refused for arriving behind the watermark", stats.late],
    ["transfers_stored_total", "counter", "Transfers committed to the graph store", store.written],
    ["labels_total", "counter", "Verdicts the model has learned from", stats.labels],
    ["window_transfers", "gauge", "Transfers in the window", stats.transfers],
    ["window_accounts", "gauge", "Accounts in the window", stats.accounts],
    ["window_triangles", "gauge", "Triangles in the window graph", stats.triangles],
    ["alerts_open", "gauge", "Alerts awaiting a verdict", stats.openAlerts],
    ["store_pending", "gauge", "Records waiting to be written", store.pending],
    ["store_up", "gauge", "1 while the graph store accepts writes", store.state === "up" ? 1 : 0],
    ["ingest_p50_seconds", "gauge", "Median time to process a transfer in memory", stats.p50Micros / 1e6],
    ["ingest_p99_seconds", "gauge", "99th percentile time to process a transfer in memory", stats.p99Micros / 1e6],
  ];
  return rows
    .map(([name, type, help, value]) => {
      const id = `graphanalysis_${name}`;
      return `# HELP ${id} ${help}\n# TYPE ${id} ${type}\n${id} ${value}\n`;
    })
    .join("");
}
