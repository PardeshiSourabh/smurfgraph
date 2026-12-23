"use client";

import type { AlertSummary, Frame } from "@graphanalysis/contract";
import type { SimulationLinkDatum, SimulationNodeDatum } from "d3-force";
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";
import type { MouseEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Panel } from "@/components/ui/panel";
import { percent } from "@/lib/format";

const RISK_TOKENS = ["--risk-0", "--risk-1", "--risk-2", "--risk-3", "--risk-4"] as const;
const MARGIN = 14;
const HIT_RADIUS = 14;
const LABELLED = 6;

const radius = (degree: number) => 3 + Math.min(7, Math.sqrt(degree) * 0.9);
const edgeKey = (e: { src: string; dst: string }) => `${e.src}>${e.dst}`;

/** Layout and painting live outside React: positions change every animation frame. */
class Scene {
  readonly #canvas: HTMLCanvasElement;
  readonly #still = window.matchMedia("(prefers-reduced-motion: reduce)");
  readonly #sim = forceSimulation<SimulationNodeDatum & Frame["graph"]["nodes"][number]>()
    .force("charge", forceManyBody().strength(-34).distanceMax(170))
    .force("x", forceX(0).strength(0.055))
    .force("y", forceY(0).strength(0.085))
    .force("collide", forceCollide(9))
    .stop();
  readonly #link = forceLink<ReturnType<typeof this.nodes>[number], SimulationLinkDatum<ReturnType<typeof this.nodes>[number]> & Frame["graph"]["edges"][number]>([])
    .id((n) => n.id)
    .distance(38)
    .strength(0.25);
  readonly #resize: ResizeObserver;
  #topology = "";
  #focus = new Set<string>();
  #raf = 0;
  #size = { w: 0, h: 0 };
  #view = { x: 0, y: 0, k: 1 };

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.#sim.force("link", this.#link);
    this.#resize = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry!.contentRect;
      const ratio = window.devicePixelRatio;
      this.#size = { w, h };
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      this.#paint(true);
    });
    this.#resize.observe(canvas);
  }

  nodes() {
    return this.#sim.nodes();
  }

  update(graph: Frame["graph"], focus: Set<string>): void {
    this.#focus = focus;
    const previous = new Map(this.nodes().map((n) => [n.id, n]));
    // Reusing node objects keeps their positions, so surviving accounts do not jump.
    this.#sim.nodes(graph.nodes.map((n) => Object.assign(previous.get(n.id) ?? this.#spawn(n, graph, previous), n)));
    this.#link.links(graph.edges.map((e) => ({ ...e, source: e.src, target: e.dst })));

    const topology = `${graph.nodes.map((n) => n.id).join()}|${graph.edges.map(edgeKey).sort().join()}`;
    const changed = topology !== this.#topology;
    this.#topology = topology;
    if (this.#still.matches) {
      if (changed) this.#sim.alpha(previous.size === 0 ? 1 : 0.3).tick(previous.size === 0 ? 250 : 60);
      this.#paint(true);
      return;
    }
    if (changed) this.#sim.alpha(Math.max(this.#sim.alpha(), previous.size === 0 ? 1 : 0.12));
    if (this.#raf === 0) this.#raf = requestAnimationFrame(this.#step);
  }

  pick(x: number, y: number) {
    let best: ReturnType<typeof this.nodes>[number] | null = null;
    let nearest = HIT_RADIUS;
    for (const n of this.nodes()) {
      const p = this.#project(n);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < nearest) [best, nearest] = [n, d];
    }
    return best;
  }

  destroy(): void {
    cancelAnimationFrame(this.#raf);
    this.#resize.disconnect();
    this.#sim.stop();
  }

  /** New accounts start beside a neighbour that is already placed. */
  #spawn(n: { id: string }, graph: Frame["graph"], placed: Map<string, SimulationNodeDatum>): SimulationNodeDatum {
    const link = graph.edges.find((e) => (e.src === n.id && placed.has(e.dst)) || (e.dst === n.id && placed.has(e.src)));
    const near = link && placed.get(link.src === n.id ? link.dst : link.src);
    return near ? { x: near.x! + 6, y: near.y! + 6 } : {};
  }

  readonly #step = (): void => {
    this.#sim.tick();
    this.#paint(false);
    // Rest once settled; the next frame from the engine wakes the loop up.
    this.#raf = this.#sim.alpha() > 0.01 ? requestAnimationFrame(this.#step) : 0;
  };

  #project(n: SimulationNodeDatum) {
    const { x, y, k } = this.#view;
    return { x: (n.x! - x) * k + this.#size.w / 2, y: (n.y! - y) * k + this.#size.h / 2 };
  }

  /** Eases the camera towards the bounding box of the layout. */
  #fit(snap: boolean): void {
    const xs = this.nodes().map((n) => n.x!);
    const ys = this.nodes().map((n) => n.y!);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(1.8, (this.#size.w - 2 * MARGIN) / Math.max(1, x1 - x0), (this.#size.h - 2 * MARGIN) / Math.max(1, y1 - y0));
    const ease = snap || this.#view.k === 1 ? 1 : 0.08;
    this.#view.x += ((x0 + x1) / 2 - this.#view.x) * ease;
    this.#view.y += ((y0 + y1) / 2 - this.#view.y) * ease;
    this.#view.k += (Math.max(0.1, k) - this.#view.k) * ease;
  }

  #paint(snap: boolean): void {
    const { w, h } = this.#size;
    const nodes = this.nodes();
    if (w === 0 || nodes.length === 0) return;
    this.#fit(snap);
    const ctx = this.#canvas.getContext("2d")!;
    const style = getComputedStyle(this.#canvas);
    const token = (name: string) => style.getPropertyValue(name).trim();
    const [surface, ink, muted, critical] = [token("--surface"), token("--ink"), token("--muted"), token("--critical")];
    const ramp = RISK_TOKENS.map(token);
    const ratio = window.devicePixelRatio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const links = this.#link.links();
    for (const pass of [false, true]) {
      ctx.strokeStyle = pass ? ink : muted;
      ctx.fillStyle = ink;
      for (const l of links) {
        const focused = this.#focus.has(edgeKey(l));
        if (focused !== pass) continue;
        const [a, b] = [this.#project(l.source as SimulationNodeDatum), this.#project(l.target as SimulationNodeDatum)];
        ctx.globalAlpha = focused ? 1 : l.evidence ? 0.45 : 0.18;
        ctx.lineWidth = focused ? 1.75 : 1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        if (focused) arrow(ctx, a, b, radius((l.target as { degree: number }).degree) + 2);
      }
    }
    ctx.globalAlpha = 1;

    for (const n of nodes) {
      const p = this.#project(n);
      const r = radius(n.degree);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = ramp[Math.min(ramp.length - 1, Math.floor(n.risk * ramp.length))]!;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = surface;
      ctx.stroke();
      if (!n.confirmed) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 2.5, 0, 2 * Math.PI);
      ctx.strokeStyle = critical;
      ctx.stroke();
    }

    ctx.font = `11px ${style.fontFamily}`;
    ctx.fillStyle = ink;
    ctx.strokeStyle = surface;
    ctx.lineWidth = 3;
    const touching = new Map<string, number>();
    for (const l of links) {
      if (!this.#focus.has(edgeKey(l))) continue;
      for (const id of [l.src, l.dst]) touching.set(id, (touching.get(id) ?? 0) + 1);
    }
    const members = nodes.filter((n) => touching.has(n.id)).sort((a, b) => touching.get(b.id)! - touching.get(a.id)!);
    // Spokes of a fan sit too close to label; name only its hub.
    for (const n of members.length > LABELLED ? members.slice(0, 1) : members) {
      const p = this.#project(n);
      const right = p.x < w - 60;
      ctx.textAlign = right ? "left" : "right";
      const x = p.x + (right ? 1 : -1) * (radius(n.degree) + 5);
      ctx.strokeText(n.id, x, p.y + 4);
      ctx.fillText(n.id, x, p.y + 4);
    }
  }
}

function arrow(ctx: CanvasRenderingContext2D, a: { x: number; y: number }, b: { x: number; y: number }, inset: number): void {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const tip = { x: b.x - Math.cos(angle) * inset, y: b.y - Math.sin(angle) * inset };
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  for (const side of [0.4, -0.4]) ctx.lineTo(tip.x - Math.cos(angle + side) * 7, tip.y - Math.sin(angle + side) * 7);
  ctx.fill();
}

export function NetworkPanel({
  graph,
  alerts,
  selected,
  onSelect,
}: {
  graph: Frame["graph"];
  alerts: AlertSummary[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  const [hovered, setHovered] = useState<{ id: string; x: number; y: number } | null>(null);

  useEffect(() => {
    const s = new Scene(canvas.current!);
    scene.current = s;
    return () => s.destroy();
  }, []);

  useEffect(() => {
    const members = new Set(alerts.find((a) => a.id === selected)?.accounts);
    const focus = graph.edges.filter((e) => e.evidence && members.has(e.src) && members.has(e.dst));
    scene.current?.update(graph, new Set(focus.map(edgeKey)));
  }, [graph, alerts, selected]);

  const at = (e: MouseEvent<HTMLCanvasElement>) => {
    const { offsetX: x, offsetY: y } = e.nativeEvent;
    return { node: scene.current?.pick(x, y) ?? null, x, y };
  };
  const tip = hovered && graph.nodes.find((n) => n.id === hovered.id);

  return (
    <Panel title="Flagged accounts" aside={<Legend />}>
      <div className="relative min-h-96 flex-1 xl:min-h-0">
        <canvas
          ref={canvas}
          role="img"
          aria-label={`${graph.nodes.length} flagged accounts and ${graph.edges.length} links between them. The alert list holds the same accounts as text.`}
          className={`absolute inset-0 size-full ${tip ? "cursor-pointer" : ""}`}
          onMouseMove={(e) => {
            const { node, x, y } = at(e);
            setHovered(node && { id: node.id, x, y });
          }}
          onMouseLeave={() => setHovered(null)}
          onClick={(e) => {
            const { node } = at(e);
            const involved = alerts.filter((a) => node !== null && a.accounts.includes(node.id));
            const target = involved.find((a) => a.focal === node?.id) ?? involved[0];
            if (target) onSelect(target.id);
          }}
        />
        {tip && (
          <div className="bg-surface border-line pointer-events-none absolute z-10 rounded border px-2 py-1 text-xs whitespace-nowrap shadow-md" style={{ left: hovered.x, top: hovered.y, transform: "translate(-50%, calc(-100% - 10px))" }}>
            <span className="font-mono">{tip.id}</span>, {tip.confirmed ? "confirmed" : `risk ${percent(tip.risk)}`}, {tip.degree} counterparties
          </div>
        )}
        {graph.nodes.length === 0 && <p className="text-muted absolute inset-0 grid place-items-center">No accounts flagged yet</p>}
      </div>
    </Panel>
  );
}

function Legend() {
  return (
    <div className="text-muted flex items-center gap-3 text-xs">
      <span className="flex items-center gap-1.5">
        Low risk
        <span className="flex gap-0.5">
          {RISK_TOKENS.map((t) => (
            <span key={t} className="size-2.5 rounded-full" style={{ background: `var(${t})` }} />
          ))}
        </span>
        High
      </span>
      <span className="flex items-center gap-1.5">
        <span className="border-critical size-2.5 rounded-full border-2" />
        Confirmed
      </span>
    </div>
  );
}
