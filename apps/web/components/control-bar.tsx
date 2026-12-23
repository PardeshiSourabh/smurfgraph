"use client";

import type { ControlRequest, Frame } from "@graphanalysis/contract";
import { Pause, Play } from "lucide-react";
import { Button, Menu, Segmented, Switch } from "@/components/ui/controls";
import { engine } from "@/lib/engine";
import { stamp, TYPOLOGY } from "@/lib/format";

const SPEEDS = { "10": "10 min/s", "30": "30 min/s", "120": "2 h/s" };

export function ControlBar({
  frame: { control, clock, source },
  live,
  attempt,
}: {
  frame: Pick<Frame, "control" | "clock" | "source">;
  live: boolean;
  attempt: (work: Promise<unknown>) => void;
}) {
  const send = (change: ControlRequest) => attempt(engine.control(change));
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-1">
      <div className="flex items-baseline gap-3">
        <span className="text-[15px] font-semibold">Transfer network monitor</span>
        <span className="font-mono tabular-nums">{stamp(clock)} UTC</span>
        <span role="status" className={live ? "text-muted" : "text-critical"}>
          {live ? (source === "simulator" ? "Simulated feed" : "Live feed") : "Reconnecting"}
        </span>
      </div>
      {source === "simulator" && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Switch label="Oracle labels alerts" checked={control.autoReview} onCheckedChange={(autoReview) => send({ autoReview })} />
          <Switch
            label="Launderers evade"
            checked={control.regime === "evasive"}
            onCheckedChange={(on) => send({ regime: on ? "evasive" : "baseline" })}
          />
          <Menu label="Inject scenario" options={TYPOLOGY} onSelect={(typology) => attempt(engine.inject({ typology }))} />
          <Segmented label="Simulation speed" value={String(control.speed) as keyof typeof SPEEDS} options={SPEEDS} onChange={(s) => send({ speed: Number(s) })} />
          <Button className="w-20" onClick={() => send({ running: !control.running })}>
            {control.running ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
            {control.running ? "Pause" : "Run"}
          </Button>
        </div>
      )}
    </header>
  );
}
