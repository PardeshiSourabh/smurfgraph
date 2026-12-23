"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertQueue } from "@/components/alert-queue";
import { CasePanel } from "@/components/case-panel";
import { ControlBar } from "@/components/control-bar";
import { LearningPanel } from "@/components/learning-panel";
import { NetworkPanel } from "@/components/network-panel";
import { StatStrip } from "@/components/stat-strip";
import { TransferTape } from "@/components/transfer-tape";
import { useFrame } from "@/lib/engine";

export function Monitor() {
  const { frame, live } = useFrame();
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const attempt = useCallback((work: Promise<unknown>) => {
    work.then(
      () => setError(null),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);

  // Open on the riskiest alert so the case panel is never blank once there is something to show.
  const first = frame?.alerts[0]?.id;
  useEffect(() => {
    if (first !== undefined) setSelected((current) => current ?? first);
  }, [first]);

  if (frame === null) {
    return (
      <main className="text-muted grid h-dvh place-items-center" role="status">
        Waiting for the engine
      </main>
    );
  }

  const summary = frame.alerts.find((a) => a.id === selected);
  return (
    <main className="flex min-h-dvh flex-col gap-2 p-2 xl:h-dvh">
      <h1 className="sr-only">Transfer network monitor</h1>
      <ControlBar frame={frame} live={live} attempt={attempt} />
      {error !== null && (
        <p role="alert" className="border-critical text-critical flex justify-between rounded-md border px-3 py-1.5">
          {error}
          <button type="button" onClick={() => setError(null)} className="underline">
            Dismiss
          </button>
        </p>
      )}
      <StatStrip stats={frame.stats} store={frame.store} control={frame.control} />
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)_minmax(0,1.1fr)] xl:grid-rows-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <NetworkPanel graph={frame.graph} alerts={frame.alerts} selected={selected} onSelect={setSelected} />
        <AlertQueue alerts={frame.alerts} selected={selected} onSelect={setSelected} />
        <CasePanel id={selected} summary={summary} labels={frame.stats.labels} attempt={attempt} />
        <LearningPanel model={frame.model} />
        <TransferTape tape={frame.tape} />
      </div>
    </main>
  );
}
