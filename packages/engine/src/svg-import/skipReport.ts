import type { SkipKind, SkipReport, SkippedEntry } from './types';

export interface SkipReportBuilder {
  add(kind: SkipKind, detail?: string): void;
  build(): SkipReport;
}

export function createSkipReport(): SkipReportBuilder {
  const counts = new Map<SkipKind, { count: number; details: string[] }>();
  return {
    add(kind, detail) {
      const existing = counts.get(kind) ?? { count: 0, details: [] };
      existing.count += 1;
      if (detail) existing.details.push(detail);
      counts.set(kind, existing);
    },
    build() {
      const skipped: SkippedEntry[] = [];
      for (const [kind, { count, details }] of counts) {
        skipped.push({
          kind,
          count,
          details: details.length > 0 ? details : undefined,
        });
      }
      return { skipped };
    },
  };
}
