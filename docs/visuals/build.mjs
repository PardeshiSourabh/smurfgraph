/**
 * Draws the README illustrations: `node docs/visuals/build.mjs`.
 *
 * Each SVG animates with CSS transforms alone, so it runs inside an <img>, and its resting
 * state is complete, so viewers who prefer reduced motion lose nothing.
 */
import { readFileSync, writeFileSync } from "node:fs";

const DIR = new URL(".", import.meta.url);
const W = 720;
const THEMES = {
  light: { bg: "#ffffff", card: "#f3f4f5", ink: "#16181b", muted: "#5b626a", line: "#b3bac1", node: "#ffffff", money: "#257de0", rules: "#d9571a", flag: "#c92f30" },
  dark: { bg: "#0d1117", card: "#161a1f", ink: "#eceef0", muted: "#949ca5", line: "#4a525a", node: "#0d1117", money: "#338ced", rules: "#e76624", flag: "#f05a5b" },
};
const r = (n) => Math.round(n * 10) / 10;

/** Collects markup and the keyframes it needs. */
class Drawing {
  #css = "";
  #body = "";
  #n = 0;
  constructor(theme, height, seconds) {
    this.t = theme;
    this.height = height;
    this.seconds = seconds;
  }
  add(markup) {
    this.#body += markup;
  }
  /** `stops` maps percent of the loop to declarations. */
  animate(stops) {
    const id = `k${this.#n++}`;
    this.#css += `@keyframes ${id}{${Object.entries(stops).map(([at, d]) => `${at}%{${d}}`).join("")}}.${id}{animation:${id} ${this.seconds}s linear infinite}`;
    return id;
  }
  text(x, y, s, { size = 17, fill = this.t.ink, weight = 400, anchor = "start", cls = "" } = {}) {
    this.add(`<text x="${r(x)}" y="${r(y)}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}" class="${cls}">${s}</text>`);
  }
  node(p, label = "", { cls = "", stroke = this.t.ink, radius = 15 } = {}) {
    this.add(`<circle cx="${r(p.x)}" cy="${r(p.y)}" r="${radius}" fill="${this.t.node}" stroke="${stroke}" stroke-width="2" class="${cls}"/>`);
    if (label) this.text(p.x, p.y + 5.5, label, { size: 15, weight: 600, anchor: "middle" });
  }
  /** Line from edge to edge of two nodes, with an arrowhead. */
  link(a, b, { gapA = 17, gapB = 19, stroke = this.t.line, dash = "", head = true } = {}) {
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const from = { x: a.x + Math.cos(angle) * gapA, y: a.y + Math.sin(angle) * gapA };
    const to = { x: b.x - Math.cos(angle) * gapB, y: b.y - Math.sin(angle) * gapB };
    const tip = [0.45, -0.45].map((s) => `L${r(to.x - Math.cos(angle + s) * 9)} ${r(to.y - Math.sin(angle + s) * 9)}`);
    this.add(`<path d="M${r(from.x)} ${r(from.y)}L${r(to.x)} ${r(to.y)}" stroke="${stroke}" stroke-width="2" fill="none" ${dash && `stroke-dasharray="${dash}"`}/>`);
    if (head) this.add(`<path d="M${r(to.x)} ${r(to.y)}${tip[0]}${tip[1]}Z" fill="${stroke}"/>`);
    return { from, to };
  }
  /** A coin that crosses the link between two points of the loop, invisible otherwise. */
  coin({ from, to }, start, end) {
    const move = `transform:translate(${r(to.x - from.x)}px,${r(to.y - from.y)}px)`;
    const cls = this.animate({
      0: "opacity:0",
      [start]: "opacity:0;transform:none",
      [start + 0.5]: "opacity:1;transform:none",
      [end]: `opacity:1;${move}`,
      [end + 0.5]: `opacity:0;${move}`,
      100: `opacity:0;${move}`,
    });
    this.add(`<circle cx="${r(from.x)}" cy="${r(from.y)}" r="6.5" fill="${this.t.money}" class="coin ${cls}"/>`);
  }
  /** Hidden until `at`, then visible to the end of the loop. */
  reveal(at) {
    return this.animate({ 0: "opacity:0", [at]: "opacity:0", [at + 3]: "opacity:1", 97: "opacity:1", 100: "opacity:0" });
  }
  toString(title) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${this.height}" role="img" aria-label="${title}" font-family="system-ui,-apple-system,'Segoe UI',sans-serif"><title>${title}</title><style>.coin{opacity:0}${this.#css}@media(prefers-reduced-motion:reduce){*{animation:none!important}}</style><rect width="${W}" height="${this.height}" rx="10" fill="${this.t.bg}"/>${this.#body}</svg>\n`;
  }
}

function patterns(theme) {
  const d = new Drawing(theme, 588, 7);
  const cards = [
    ["Cycle", "Money returns to where it began", "Innocent twin: friends settling up", cycle],
    ["Fan-in", "Many accounts pay one", "Innocent twin: a fundraiser", (o) => fan(o, true)],
    ["Fan-out", "One account pays many", "Innocent twin: payroll", (o) => fan(o, false)],
    ["Pass-through", "Money arrives and leaves at once", "Innocent twin: escrow", passThrough],
  ];
  cards.forEach(([name, meaning, twin, draw], i) => {
    const o = { x: 12 + (i % 2) * 352, y: 12 + Math.floor(i / 2) * 286 };
    d.add(`<rect x="${o.x}" y="${o.y}" width="344" height="278" rx="8" fill="${theme.card}"/>`);
    d.text(o.x + 18, o.y + 32, name, { size: 20, weight: 650 });
    d.text(o.x + 18, o.y + 226, meaning);
    d.text(o.x + 18, o.y + 252, twin, { size: 15, fill: theme.muted });
    d.text(o.x + 326, o.y + 32, "Flagged", { size: 16, weight: 600, anchor: "end", fill: theme.flag, cls: d.reveal(72) });
    draw({ x: o.x + 172, y: o.y + 122 });
  });
  return d.toString("Four shapes the engine looks for: cycle, fan-in, fan-out and pass-through, each with an innocent twin");

  function flagged(p) {
    d.add(`<circle cx="${r(p.x)}" cy="${r(p.y)}" r="20" fill="none" stroke="${theme.flag}" stroke-width="2.5" class="${d.reveal(72)}"/>`);
  }
  function cycle(c) {
    const ring = [-90, 0, 90, 180].map((a) => ({ x: c.x + 100 * Math.cos((a * Math.PI) / 180), y: c.y + 58 * Math.sin((a * Math.PI) / 180) }));
    ring.forEach((p, i) => d.coin(d.link(p, ring[(i + 1) % 4]), 5 + i * 16, 20 + i * 16));
    ring.forEach((p, i) => d.node(p, "ABCD"[i]));
    ring.forEach(flagged);
  }
  function fan(c, inward) {
    const hub = { x: c.x + (inward ? 90 : -90), y: c.y };
    for (let i = 0; i < 6; i++) {
      const p = { x: c.x + (inward ? -90 : 90), y: c.y - 70 + i * 28 };
      const small = { gapA: inward ? 10 : 17, gapB: inward ? 22 : 13 };
      d.coin(inward ? d.link(p, hub, small) : d.link(hub, p, small), 5 + i * 9, 20 + i * 9);
      d.node(p, "", { radius: 8 });
    }
    d.node(hub);
    flagged(hub);
  }
  function passThrough(c) {
    const [a, m, b] = [-115, 0, 115].map((x) => ({ x: c.x + x, y: c.y }));
    d.coin(d.link(a, m), 10, 35);
    d.coin(d.link(m, b), 40, 65);
    [a, m, b].forEach((p) => d.node(p));
    d.text(c.x - 58, c.y - 20, "$9,800", { size: 15, fill: theme.muted, anchor: "middle" });
    d.text(c.x + 58, c.y - 20, "$9,600", { size: 15, fill: theme.muted, anchor: "middle" });
    d.text(c.x, c.y + 48, "20 minutes later", { size: 15, fill: theme.muted, anchor: "middle" });
    flagged(m);
  }
}

function learning(theme) {
  const d = new Drawing(theme, 300, 8);
  const rows = [
    ["Cycle", "A, B, C, D", 0.71, 0.71],
    ["Fan-in", "eight payers to B", 0.54, 0.86],
    ["Pass-through", "C to E", 0.48, 0.79],
    ["Fan-out", "payroll", 0.4, 0.12],
  ];
  const [x0, width] = [330, 270];
  d.text(24, 38, "One decision rescores every open alert", { size: 20, weight: 650 });
  rows.forEach(([name, who, before, after], i) => {
    const y = 84 + i * 52;
    d.text(24, y, name, { weight: 600 });
    d.text(24, y + 20, who, { size: 15, fill: theme.muted });
    d.add(`<rect x="${x0}" y="${y - 8}" width="${width}" height="12" rx="3" fill="${theme.card}"/>`);
    if (i === 0) {
      d.add(`<rect x="${x0}" y="${y - 8}" width="${r(width * before)}" height="12" rx="3" fill="${theme.money}"/>`);
      d.add(`<g class="${d.reveal(25)}"><rect x="${x0 - 2}" y="${y - 15}" width="${width + 104}" height="28" rx="6" fill="${theme.bg}"/><path d="M${x0 + 6} ${y - 1}l6 6 12-13" fill="none" stroke="${theme.flag}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
      d.text(x0 + 34, y + 5, "You confirm: laundering", { weight: 600 });
      d.add("</g>");
      return;
    }
    const from = r(before / after);
    const grow = d.animate({ 0: `transform:scaleX(${from})`, 32: `transform:scaleX(${from})`, 46: "transform:scaleX(1)", 97: "transform:scaleX(1)", 100: `transform:scaleX(${from})` });
    d.add(`<rect x="${x0}" y="${y - 8}" width="${r(width * after)}" height="12" rx="3" fill="${theme.money}" class="${grow}" style="transform-origin:${x0}px 0"/>`);
    const old = d.animate({ 0: "opacity:1", 36: "opacity:1", 39: "opacity:0", 98: "opacity:0", 100: "opacity:1" });
    d.add(`<g opacity="0" class="${old}">`);
    d.text(W - 24, y + 4, `${before * 100}%`, { weight: 600, anchor: "end" });
    d.add("</g>");
    d.text(W - 24, y + 4, `${after * 100}%`, { weight: 600, anchor: "end", cls: d.animate({ 0: "opacity:0", 39: "opacity:0", 42: "opacity:1", 97: "opacity:1", 99: "opacity:0", 100: "opacity:0" }) });
  });
  return d.toString("Illustration: confirming one cycle raises the scores of alerts that share its accounts and lowers an unrelated payroll alert");
}

function tracing(theme) {
  const d = new Drawing(theme, 270, 7);
  const [a, b, c, x, e] = [{ x: 70, y: 100 }, { x: 250, y: 100 }, { x: 430, y: 100 }, { x: 430, y: 205 }, { x: 610, y: 100 }];
  d.text(24, 38, "Money can only be passed on after it arrives", { size: 20, weight: 650 });
  const time = (p, q, s, options) => d.text((p.x + q.x) / 2, (p.y + q.y) / 2 - 12, s, { size: 15, anchor: "middle", ...options });
  d.coin(d.link(a, b), 8, 28);
  d.coin(d.link(b, c), 34, 54);
  d.coin(d.link(c, e), 60, 80);
  d.link(b, x, { dash: "5 6" });
  time(a, b, "10:00");
  time(b, c, "10:20");
  time(c, e, "10:45");
  d.text(300, 180, "09:40", { size: 15, fill: theme.muted, anchor: "middle" });
  [a, b, c, x, e].forEach((p, i) => d.node(p, "ABDCE"[i], i === 3 ? { stroke: theme.line } : {}));
  [[a, 4], [b, 28], [c, 54], [e, 80]].forEach(([p, at]) =>
    d.add(`<circle cx="${p.x}" cy="${p.y}" r="20" fill="none" stroke="${theme.money}" stroke-width="2.5" class="${d.reveal(at)}"/>`),
  );
  d.text(462, 202, "Skipped: B paid C before", { size: 15, fill: theme.muted });
  d.text(462, 222, "A's money reached B", { size: 15, fill: theme.muted });
  return d.toString("Tracing from A follows B, D and E in time order and skips C, which B paid before receiving A's money");
}

function results(theme) {
  const { series, seeds, days } = JSON.parse(readFileSync(new URL("benchmark.json", DIR), "utf8"));
  const d = new Drawing(theme, 372, 9);
  const plot = { x: 60, y: 84, w: 490, h: 230 };
  const px = (day) => plot.x + ((day - 3) / (days - 3)) * plot.w;
  const py = (v) => plot.y + (1 - v) * plot.h;
  const change = days / 2;
  d.text(24, 34, "When launderers change tactics, hand-set rules fall behind", { size: 20, weight: 650 });
  d.text(24, 58, "Average precision of alert ranking, trailing three days", { size: 15, fill: theme.muted });
  for (const v of [0, 0.5, 1]) {
    d.add(`<path d="M${plot.x} ${py(v)}h${plot.w}" stroke="${theme.line}" stroke-opacity=".5"/>`);
    d.text(plot.x - 10, py(v) + 5, v.toFixed(1), { size: 15, fill: theme.muted, anchor: "end" });
  }
  for (const day of [5, 10, 15, 20, 25, 30]) d.text(px(day), plot.y + plot.h + 22, day === 5 ? "Day 5" : day, { size: 15, fill: theme.muted, anchor: "middle" });
  d.add(`<path d="M${r(px(change))} ${plot.y}v${plot.h}" stroke="${theme.ink}" stroke-dasharray="4 5"/>`);
  d.text(px(change) - 8, plot.y + plot.h - 12, "Tactics change", { size: 15, anchor: "end" });
  for (const [key, colour, name] of [["none", theme.rules, "Hand-set rules"], ["active", theme.money, "Learned model"]]) {
    const line = series[key].map((v, i) => `${i ? "L" : "M"}${r(px(i + 3))} ${r(py(v))}`).join("");
    const draw = d.animate({ 0: "stroke-dashoffset:1", 60: "stroke-dashoffset:0", 100: "stroke-dashoffset:0" });
    d.add(`<path d="${line}" pathLength="1" stroke-dasharray="1" fill="none" stroke="${colour}" stroke-width="3" stroke-linejoin="round" class="${draw}"/>`);
    const end = series[key].at(-1);
    d.text(plot.x + plot.w + 12, py(end) + 1, name, { weight: 600, size: 16 });
    d.text(plot.x + plot.w + 12, py(end) + 20, end.toFixed(2), { size: 16, fill: theme.muted });
  }
  d.text(24, 360, `Mean of ${seeds} simulated runs`, { size: 14, fill: theme.muted });
  return d.toString("Line chart: after tactics change on day 15 the hand-set rules lose precision while the learned model stays high");
}

for (const [name, draw] of Object.entries({ patterns, learning, tracing, results })) {
  for (const [mode, theme] of Object.entries(THEMES)) writeFileSync(new URL(`${name}-${mode}.svg`, DIR), draw(theme));
}
