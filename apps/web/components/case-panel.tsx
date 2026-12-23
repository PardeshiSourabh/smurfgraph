"use client";

import type { AlertDetail, AlertSummary, Trace, TraceDirection, Verdict } from "@graphanalysis/contract";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Status } from "@/components/alert-queue";
import { Button } from "@/components/ui/controls";
import { Panel } from "@/components/ui/panel";
import { engine } from "@/lib/engine";
import { FEATURE, PATTERN, percent, stamp, usd } from "@/lib/format";

export function CasePanel({
  id,
  summary,
  labels,
  attempt,
}: {
  id: string | null;
  summary: AlertSummary | undefined;
  labels: number;
  attempt: (work: Promise<unknown>) => void;
}) {
  const [detail, setDetail] = useState<AlertDetail | null>(null);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [tracing, setTracing] = useState(false);
  const [gone, setGone] = useState(false);
  const updatedAt = summary?.updatedAt;

  useEffect(() => {
    setTrace(null);
    setGone(false);
  }, [id]);

  // A new label rescores every open alert and new evidence changes this one: reload on either.
  useEffect(() => {
    if (id === null || gone) return;
    const abort = new AbortController();
    engine.alert(id, abort.signal).then(setDetail, () => {
      // The last known state stays on screen; an alert that aged out will not come back.
      if (!abort.signal.aborted) setGone(true);
    });
    return () => abort.abort();
  }, [id, updatedAt, labels, gone]);

  if (detail === null || detail.id !== id) {
    return (
      <Panel title="Case" className="xl:row-span-2">
        <p className="text-muted px-3 py-4">{id === null ? "Select an alert to investigate" : gone ? "This alert has left the window" : "Loading"}</p>
      </Panel>
    );
  }

  const decide = (verdict: Verdict) => attempt(engine.decide(detail.id, { verdict }).then(setDetail));
  const follow = (direction: TraceDirection) => {
    const edge = direction === "downstream" ? detail.evidence[0]! : detail.evidence.at(-1)!;
    setTracing(true);
    attempt(
      engine
        .trace(detail.focal, direction, edge.ts)
        .then(setTrace)
        .finally(() => setTracing(false)),
    );
  };

  return (
    <Panel title={`Case ${detail.id}`} className="xl:row-span-2" aside={<Status status={detail.status} />}>
      <div className="max-h-[36rem] min-h-0 flex-1 overflow-y-auto xl:max-h-none">
        <div className="border-line grid gap-3 border-b p-3">
          <p>
            {PATTERN[detail.pattern]} around <span className="font-mono">{detail.focal}</span>: {detail.evidence.length} transfers,{" "}
            {usd(detail.amount)}
          </p>
          <dl className="grid grid-cols-2 gap-3">
            <Reading label="Learned model" value={detail.score} swatch="bg-learned" />
            <Reading label="Hand-set rules" value={detail.priorScore} swatch="bg-frozen" />
          </dl>
          {gone ? (
            <p className="text-muted text-xs">This alert has left the window. Its transfers can still be traced.</p>
          ) : detail.status === "open" ? (
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={() => decide("confirmed")}>Confirm laundering</Button>
              <Button onClick={() => decide("dismissed")}>Dismiss</Button>
            </div>
          ) : (
            <p className="text-muted text-xs">Decided by {detail.reviewer === "oracle" ? "the simulator's oracle" : "an analyst"}</p>
          )}
        </div>

        <Section title="What drives the score" note="Log-odds: red raises, blue lowers">
          <Contributions rows={detail.contributions} />
        </Section>

        <Section title="Evidence">
          <Transfers rows={detail.evidence} />
        </Section>

        <Section
          title="Follow the money"
          note={trace === null ? "Full history, forward or back in time" : `${trace.backend === "janusgraph" ? "JanusGraph" : "Memory store"}, ${trace.millis.toFixed(0)} ms${trace.truncated ? ", truncated" : ""}`}
        >
          <div className="grid grid-cols-2 gap-2 pb-2">
            <Button disabled={tracing} onClick={() => follow("upstream")}>
              Trace sources
            </Button>
            <Button disabled={tracing} onClick={() => follow("downstream")}>
              Trace destinations
            </Button>
          </div>
          {trace !== null && trace.hops.length === 0 && <p className="text-muted">No transfers of $500 or more in that direction</p>}
          {trace?.hops.map((hop) => (
            <div key={hop.depth} className="pb-2">
              <h4 className="text-muted text-xs">
                Hop {hop.depth}, {hop.transfers.length} {hop.transfers.length === 1 ? "transfer" : "transfers"}
              </h4>
              <Transfers rows={hop.transfers.slice(0, 12)} />
              {hop.transfers.length > 12 && <p className="text-muted text-xs">and {hop.transfers.length - 12} more</p>}
            </div>
          ))}
        </Section>
      </div>
    </Panel>
  );
}

function Reading({ label, value, swatch }: { label: string; value: number; swatch: string }) {
  return (
    <div>
      <dt className="text-muted flex items-center gap-1.5 text-xs">
        <span className={`size-2 rounded-xs ${swatch}`} />
        {label}
      </dt>
      <dd className="text-2xl leading-8 font-medium">{percent(value)}</dd>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="border-line border-b p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 pb-1.5">
        <h3 className="font-medium">{title}</h3>
        {note !== undefined && <span className="text-muted text-xs">{note}</span>}
      </div>
      {children}
    </section>
  );
}

function Contributions({ rows }: { rows: AlertDetail["contributions"] }) {
  const shown = rows.filter((r) => Math.abs(r.logit) >= 0.05).sort((a, b) => Math.abs(b.logit) - Math.abs(a.logit));
  const scale = Math.max(1, ...shown.map((r) => Math.abs(r.logit)));
  return (
    <ul>
      {shown.map(({ feature, logit }) => (
        <li key={feature} className="grid grid-cols-[8.5rem_1fr_2.75rem] items-center gap-2 leading-5">
          <span className="truncate">{FEATURE[feature]}</span>
          <span className="relative h-2">
            <span
              className={`absolute inset-y-0 ${logit > 0 ? "bg-raises left-1/2 rounded-r-xs" : "bg-lowers right-1/2 rounded-l-xs"}`}
              style={{ width: `${(Math.abs(logit) / scale) * 50}%` }}
            />
            <span className="bg-muted absolute -inset-y-1.5 left-1/2 w-px" />
          </span>
          <span className="text-right tabular-nums">{`${logit > 0 ? "+" : "−"}${Math.abs(logit).toFixed(2)}`}</span>
        </li>
      ))}
    </ul>
  );
}

function Transfers({ rows }: { rows: AlertDetail["evidence"] }) {
  return (
    <table className="w-full tabular-nums">
      <tbody>
        {rows.map((t) => (
          <tr key={t.id}>
            <td className="text-muted text-xs whitespace-nowrap">{stamp(t.ts)}</td>
            <td className="px-2 font-mono text-xs">
              {t.src} <span className="text-muted">to</span> {t.dst}
            </td>
            <td className="text-right">{usd(t.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
