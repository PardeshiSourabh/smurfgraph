"use client";

import type { AlertSummary } from "@graphanalysis/contract";
import { CircleCheck, CircleSlash } from "lucide-react";
import { useState } from "react";
import { Segmented } from "@/components/ui/controls";
import { Panel } from "@/components/ui/panel";
import { clock as time, PATTERN, percent, usdShort } from "@/lib/format";

const VIEWS = { risk: "Riskiest", information: "Best to label", decided: "Decided" };

const ORDER = {
  risk: (alerts: AlertSummary[]) => alerts.filter((a) => a.status === "open").sort((a, b) => b.score - a.score),
  information: (alerts: AlertSummary[]) => alerts.filter((a) => a.status === "open").sort((a, b) => b.information - a.information),
  decided: (alerts: AlertSummary[]) => alerts.filter((a) => a.status !== "open"),
} satisfies Record<keyof typeof VIEWS, unknown>;

const HINT = {
  risk: "Open alerts by posterior probability of laundering",
  information: "Open alerts whose label would teach the model most",
  decided: "Recently confirmed or dismissed",
} satisfies Record<keyof typeof VIEWS, string>;

export function AlertQueue({
  alerts,
  selected,
  onSelect,
}: {
  alerts: AlertSummary[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [view, setView] = useState<keyof typeof VIEWS>("risk");
  const [held, setHeld] = useState<string[] | null>(null);
  const ranked = ORDER[view]([...alerts]);
  // Rows re-rank twice a second; hold the order under the pointer so a click lands on its target.
  const byId = new Map(ranked.map((a) => [a.id, a]));
  const rows = held === null ? ranked : held.flatMap((id) => byId.get(id) ?? []);

  return (
    <Panel
      title="Alerts"
      aside={
        <Segmented
          label="Alert order"
          value={view}
          options={VIEWS}
          onChange={(next) => {
            setView(next);
            setHeld(null);
          }}
        />
      }
    >
      <p className="text-muted border-line border-b px-3 py-1 text-xs">{HINT[view]}</p>
      <ul
        className="max-h-96 min-h-0 flex-1 overflow-y-auto xl:max-h-none"
        onPointerEnter={() => setHeld(ranked.map((a) => a.id))}
        onPointerLeave={() => setHeld(null)}
      >
        {rows.length === 0 && <li className="text-muted px-3 py-4">Nothing here yet</li>}
        {rows.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              aria-pressed={a.id === selected}
              onClick={() => onSelect(a.id)}
              className="border-line hover:bg-raised aria-pressed:bg-raised grid w-full grid-cols-[minmax(0,1fr)_auto_5.5rem] items-center gap-x-3 border-b px-3 py-1.5 text-left transition-colors focus-visible:-outline-offset-2"
            >
              <span className="min-w-0">
                <span className="block truncate">{PATTERN[a.pattern]}</span>
                <span className="text-muted block truncate text-xs">
                  <span className="font-mono">{a.focal}</span>, {a.transferCount} transfers
                </span>
              </span>
              <span className="text-right tabular-nums">
                <span className="block">{usdShort(a.amount)}</span>
                <span className="text-muted block text-xs">{time(a.openedAt)}</span>
              </span>
              {a.status === "open" ? <Score value={a.score} /> : <Status status={a.status} />}
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Score({ value }: { value: number }) {
  return (
    <span className="grid grid-cols-[1fr_2.25rem] items-center gap-1.5">
      <span className="bg-raised h-1.5 overflow-hidden rounded-sm">
        <span className="bg-learned block h-full origin-left rounded-sm transition-transform duration-300" style={{ transform: `scaleX(${value})` }} />
      </span>
      <span className="text-right tabular-nums">{percent(value)}</span>
    </span>
  );
}

export function Status({ status }: Pick<AlertSummary, "status">) {
  if (status === "open") return <span className="text-muted">Open</span>;
  const confirmed = status === "confirmed";
  const Icon = confirmed ? CircleCheck : CircleSlash;
  return (
    <span className="flex items-center gap-1 text-xs">
      <Icon size={13} aria-hidden className={confirmed ? "text-critical" : "text-muted"} />
      {confirmed ? "Confirmed" : "Dismissed"}
    </span>
  );
}
