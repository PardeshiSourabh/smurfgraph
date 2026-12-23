import type { Frame } from "@graphanalysis/contract";
import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { count } from "@/lib/format";

const STATE = {
  up: { text: "Up", Icon: CircleCheck, tone: "text-good" },
  connecting: { text: "Connecting", Icon: LoaderCircle, tone: "text-warning" },
  retrying: { text: "Retrying", Icon: CircleAlert, tone: "text-critical" },
} satisfies Record<Frame["store"]["state"], unknown>;

export function StatStrip({ stats, store, control }: Pick<Frame, "stats" | "store" | "control">) {
  const { text, Icon, tone } = STATE[store.state];
  const tiles = {
    "Events per second": count(stats.eventsPerSecond),
    "Hot path p99": `${count(stats.p99Micros)} µs`,
    "Transfers in window": count(stats.transfers),
    "Active accounts": count(stats.accounts),
    Triangles: count(stats.triangles),
    Transitivity: stats.transitivity.toFixed(3),
    "Open alerts": count(stats.openAlerts),
    "Labels learned": count(stats.labels),
  };
  return (
    <dl className="bg-line border-line grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-md border sm:grid-cols-3 lg:grid-cols-9">
      {Object.entries(tiles).map(([label, value]) => (
        <div key={label} className="bg-surface px-3 py-2">
          <dt className="text-muted truncate text-xs">{label}</dt>
          <dd className="text-lg leading-6 font-medium tabular-nums">{value}</dd>
        </div>
      ))}
      <div className="bg-surface col-span-2 px-3 py-2 sm:col-span-1" title={store.error ?? undefined}>
        <dt className="text-muted truncate text-xs">{store.backend === "janusgraph" ? "JanusGraph" : "Memory store"}</dt>
        <dd className="flex items-center gap-1.5 text-lg leading-6 font-medium">
          <Icon size={15} className={tone} aria-hidden />
          {control.throttled ? "Throttled" : text}
          <span className="text-muted truncate text-xs font-normal tabular-nums">{count(store.pending)} queued</span>
        </dd>
      </div>
    </dl>
  );
}
