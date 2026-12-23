"use client";

import type { Frame, QualityPoint } from "@graphanalysis/contract";
import type { PointerEvent } from "react";
import { useState } from "react";
import { Panel } from "@/components/ui/panel";
import { count, FEATURE } from "@/lib/format";

const SERIES = {
  learned: { name: "Learned", stroke: "stroke-learned", fill: "fill-learned", swatch: "bg-learned" },
  frozen: { name: "Hand-set rules", stroke: "stroke-frozen", fill: "fill-frozen", swatch: "bg-frozen" },
};
const KEYS = ["learned", "frozen"] as const;

export function LearningPanel({ model }: Pick<Frame, "model">) {
  return (
    <Panel title="Model">
      <div className="grid min-h-0 flex-1 sm:grid-cols-2">
        <div className="border-line flex min-h-52 min-w-0 flex-col border-b p-3 sm:border-r sm:border-b-0">
          <h3 className="font-medium">Average precision</h3>
          {model.quality === null ? (
            <p className="text-muted pt-2">An external feed has no ground truth to score against</p>
          ) : model.quality.length < 2 ? (
            <p className="text-muted pt-2">Appears after 50 alerts, each scored before it is labelled</p>
          ) : (
            <Quality points={model.quality} />
          )}
        </div>
        <div className="flex min-h-0 min-w-0 flex-col p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 pb-1">
            <h3 className="font-medium">Feature weights</h3>
            <span className="text-muted text-xs">Dot: learned, ±1 sd. Tick: hand-set</span>
          </div>
          <Weights rows={model.weights} />
        </div>
      </div>
    </Panel>
  );
}

function Quality({ points }: { points: QualityPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const at = points[hover ?? points.length - 1] ?? points.at(-1)!;
  const x = (i: number) => (i / (points.length - 1)) * 100;
  const floor = points.every((p) => Math.min(p.learned, p.frozen) >= 0.5) ? 0.5 : 0;
  const ticks = [1, (1 + floor) / 2, floor];
  const y = (v: number) => ((1 - v) / (1 - floor)) * 100;
  const locate = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - box.left) / box.width) * (points.length - 1));
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  };

  return (
    <>
      <dl className="flex flex-wrap gap-x-4 text-xs">
        {KEYS.map((k) => (
          <div key={k} className="flex items-center gap-1.5">
            <span className={`size-2 rounded-xs ${SERIES[k].swatch}`} />
            <dt className="text-muted">{SERIES[k].name}</dt>
            <dd className="font-medium tabular-nums">{at[k].toFixed(2)}</dd>
          </div>
        ))}
      </dl>
      <div className="grid min-h-0 flex-1 grid-cols-[2.25rem_1fr] pt-3">
        <div className="text-muted relative text-xs tabular-nums">
          {ticks.map((v) => (
            <span key={v} className="absolute -translate-y-1/2" style={{ top: `${y(v)}%` }}>
              {v.toFixed(2)}
            </span>
          ))}
        </div>
        <div className="relative touch-pan-y" onPointerMove={locate} onPointerLeave={() => setHover(null)}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" role="img" aria-label="Average precision of the learned model and the hand-set rules over the last 300 alerts">
            {ticks.map((v) => (
              <line key={v} x1="0" x2="100" y1={y(v)} y2={y(v)} className="stroke-line" vectorEffect="non-scaling-stroke" />
            ))}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1="0" y2="100" className="stroke-muted" vectorEffect="non-scaling-stroke" />}
            {KEYS.toReversed().map((k) => (
              <polyline key={k} fill="none" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className={SERIES[k].stroke} points={points.map((p, i) => `${x(i)},${y(p[k])}`).join(" ")} />
            ))}
          </svg>
        </div>
      </div>
      <p className="text-muted pt-2 text-xs">
        {count(at.alerts)} alerts scored, {count(at.labels)} labels
      </p>
    </>
  );
}

function Weights({ rows }: { rows: Frame["model"]["weights"] }) {
  const bound = Math.max(4, ...rows.map((w) => Math.abs(w.mean) + w.sd));
  const pos = (v: number) => `${((v + bound) / (2 * bound)) * 100}%`;
  return (
    <ul className="flex min-h-56 flex-1 flex-col justify-between overflow-y-auto text-xs leading-4">
      {rows.map(({ feature, prior, mean, sd }) => (
        <li key={feature} className="grid grid-cols-[7.5rem_1fr_2.5rem] items-center gap-2">
          <span className="truncate">{FEATURE[feature]}</span>
          <span className="relative h-3">
            <span className="bg-line absolute inset-y-0 left-1/2 w-px" />
            <span className="bg-learned/35 absolute top-1/2 h-1 -translate-y-1/2 rounded-sm" style={{ left: pos(mean - sd), right: `calc(100% - ${pos(mean + sd)})` }} />
            <span className="bg-frozen absolute inset-y-0 w-0.5 -translate-x-1/2" style={{ left: pos(prior) }} />
            <span className="bg-learned absolute top-1/2 size-2 -translate-1/2 rounded-full" style={{ left: pos(mean) }} />
          </span>
          <span className="text-right tabular-nums">{mean.toFixed(2).replace("-", "−")}</span>
        </li>
      ))}
    </ul>
  );
}
