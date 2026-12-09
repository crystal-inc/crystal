import type { INode } from 'svgson';
import { cssToRgba } from '@repo/paint';
import type { BuiltinEffect } from '@repo/paint';
import type { SkipReportBuilder } from './skipReport';

function num(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Parse an SVG <filter> element into an array of engine Effects.
 * Currently supports feGaussianBlur (→ blur) and feDropShadow (→ dropShadow).
 * Unknown primitives are reported and skipped.
 */
export function parseFilter(
  node: INode,
  report: SkipReportBuilder,
): BuiltinEffect[] {
  const out: BuiltinEffect[] = [];
  for (const prim of node.children ?? []) {
    if (prim.name === 'feGaussianBlur') {
      const radius = num(prim.attributes.stdDeviation, 0);
      out.push({ type: 'blur', visible: true, radius });
    } else if (prim.name === 'feDropShadow') {
      const dx = num(prim.attributes.dx, 0);
      const dy = num(prim.attributes.dy, 0);
      const stdDev = num(prim.attributes.stdDeviation, 0);
      const flood = prim.attributes['flood-color'] ?? 'black';
      const floodOpacity = num(prim.attributes['flood-opacity'], 1);
      const rgba = cssToRgba(flood) ?? { r: 0, g: 0, b: 0, a: 1 };
      out.push({
        type: 'dropShadow',
        visible: true,
        offset: { x: dx, y: dy },
        radius: stdDev,
        color: { ...rgba, a: rgba.a * floodOpacity },
      });
    } else {
      report.add('filter-primitive', prim.name);
    }
  }
  return out;
}
