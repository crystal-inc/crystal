import type { SvgLossyKind, SvgLossyEntry, SvgLossyReport } from './types';

/**
 * Accumulates lossy-conversion entries during a serialization pass. Mirrors
 * `svg-import/skipReport.ts` — one entry per kind, deduplicated with a running
 * count + optional detail strings.
 */
export interface SvgLossyReportBuilder {
  add(kind: SvgLossyKind, detail?: string): void;
  build(): SvgLossyReport;
}

export function createSvgLossyReport(): SvgLossyReportBuilder {
  const counts = new Map<SvgLossyKind, { count: number; details: string[] }>();
  return {
    add(kind, detail) {
      const existing = counts.get(kind) ?? { count: 0, details: [] };
      existing.count += 1;
      if (detail) existing.details.push(detail);
      counts.set(kind, existing);
    },
    build() {
      const lossy: SvgLossyEntry[] = [];
      for (const [kind, { count, details }] of counts) {
        lossy.push({ kind, count, details: details.length > 0 ? details : undefined });
      }
      return { lossy };
    },
  };
}
