'use client';
import { useState } from 'react';
import type { Point } from '@/lib/stats';

const W = 320, H = 132, L = 26, R = 10, T = 12, B = 8;
/** Disagreement score, one point per first email reviewed, oldest first. */
export function ScoreChart({ points, line }: { points: Point[]; line: number }) {
  const [on, set] = useState<number | null>(null);
  const p = points.slice(-20), x = (i: number) => (p.length === 1 ? (L + W - R) / 2 : L + 6 + (i * (W - L - R - 12)) / (p.length - 1)), y = (v: number) => T + ((100 - v) / 100) * (H - T - B);
  const a = on == null ? null : p[on], step = p.length > 1 ? x(1) - x(0) : W;
  return <figure className="relative">
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="group" aria-label={`Disagreement score for the last ${p.length} first emails`} onMouseLeave={() => set(null)}>
      {[0, 100].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-border" /><text x={L - 5} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground text-[9px] tnum">{v}</text></g>)}
      <line x1={L} x2={W - R} y1={y(line)} y2={y(line)} strokeDasharray="4 3" className="stroke-muted-foreground" />
      <text x={W - R} y={y(line) - 4} textAnchor="end" className="fill-muted-foreground text-[9px]">Review above {line}</text>
      <polyline points={p.map((d, i) => `${x(i)},${y(d.score)}`).join(' ')} fill="none" strokeWidth={2} strokeLinejoin="round" className="stroke-primary" />
      {a && <line x1={x(on!)} x2={x(on!)} y1={T} y2={H - B} className="stroke-input" />}
      {p.map((d, i) => <g key={d.id}><circle cx={x(i)} cy={y(d.score)} r={on === i ? 5 : 4} strokeWidth={2} className={`stroke-card ${d.score > line ? 'fill-destructive' : 'fill-primary'}`} />
        <rect x={x(i) - step / 2} y={0} width={step} height={H} fill="transparent" tabIndex={0} role="img" aria-label={`${d.name}: ${d.score}, ${d.outcome}`} onMouseEnter={() => set(i)} onFocus={() => set(i)} onBlur={() => set(null)} className="outline-none" /></g>)}
    </svg>
    <figcaption className="mt-1 min-h-5 text-xs text-muted-foreground" aria-live="polite">{a ? <><b className="text-foreground">{a.name}</b>: {a.score}, {a.outcome}</> : 'One point per first email you reviewed, oldest first.'}</figcaption>
  </figure>;
}
