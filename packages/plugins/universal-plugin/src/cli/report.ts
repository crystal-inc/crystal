import {
  CAPABILITIES,
  supportFor,
  targetKindsFor,
  type Support,
} from '../capabilities/descriptor';
import { HOST_IDS, type HostId } from '../host';

export interface MethodSupport {
  method: string;
  support: Support | 'conditional' | 'missing';
}
export interface HostReport {
  host: HostId;
  entries: MethodSupport[];
  unavailable: string[];
}

const KNOWN = new Set(CAPABILITIES.map((c) => c.method));

export function buildReports(usedMethods: ReadonlySet<string>): HostReport[] {
  const used = [...usedMethods].sort();
  return HOST_IDS.map((host) => {
    const entries: MethodSupport[] = used.map((method) => ({
      method,
      support: !KNOWN.has(method)
        ? 'missing'
        : targetKindsFor(method)
          ? 'conditional'
          : (supportFor(method, host) as Support),
    }));
    const unavailable = entries
      .filter((e) => e.support === 'unavailable')
      .map((e) => e.method);
    return { host, entries, unavailable };
  });
}

export function isBlockedEverywhere(reports: readonly HostReport[]): string[] {
  if (reports.length === 0) return [];
  const perHost = reports.map((r) => new Set(r.unavailable));
  const first = reports[0]!.entries.map((e) => e.method);
  return first.filter((m) => perHost.every((s) => s.has(m)));
}

const LABEL: Record<MethodSupport['support'], string> = {
  map: 'map',
  emulate: 'EMULATE',
  degrade: 'CONVERT/degrade',
  unavailable: 'UNAVAILABLE',
  conditional: 'CONDITIONAL-TARGET',
  missing: 'MISSING-FROM-REGISTRY',
};

export function formatReports(reports: readonly HostReport[]): string {
  const lines: string[] = [];
  for (const r of reports) {
    const counts = r.entries.reduce<Record<string, number>>((a, e) => {
      a[e.support] = (a[e.support] ?? 0) + 1;
      return a;
    }, {});
    lines.push(
      `${r.host}: ${r.entries.length} calls  ${JSON.stringify(counts)}`,
    );
    for (const e of r.entries) {
      if (e.support !== 'map')
        lines.push(`    • ${e.method} → ${LABEL[e.support]}`);
    }
  }
  return lines.join('\n');
}
