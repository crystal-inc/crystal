import type { Capability } from './capabilities';
import type { HostId } from './host';
import { SDK_API_VERSION } from './apiVersion';

export interface HostProfile {
  host: HostId;
  apiVersion: string;
  capabilities: ReadonlySet<Capability>;
  /** How a host-breaking change is remediated for shipped plugins (D1, per host). */
  remediationMode: 'runtime' | 'rebuild';
}

export interface Requires {
  /** Floor of the form ">=X.Y" or ">=X.Y.Z". */
  universal: string;
  capabilities: readonly Capability[];
}

const parse = (v: string): [number, number, number] => {
  const [a = 0, b = 0, c = 0] = v
    .replace(/^[^\d]*/, '')
    .split('.')
    .map((n) => Number(n) || 0);
  return [a, b, c];
};

const gte = (actual: string, floor: string): boolean => {
  const [a1, b1, c1] = parse(actual);
  const [a2, b2, c2] = parse(floor);
  if (a1 !== a2) return a1 > a2;
  if (b1 !== b2) return b1 > b2;
  return c1 >= c2;
};

export function negotiate(
  requires: Requires,
  profile: HostProfile,
  sdkVersion: string = SDK_API_VERSION,
): { ok: boolean; missingCapabilities: Capability[]; versionOk: boolean } {
  const versionOk = gte(sdkVersion, requires.universal.replace('>=', ''));
  const missingCapabilities = requires.capabilities.filter(
    (c) => !profile.capabilities.has(c),
  );
  return {
    ok: versionOk && missingCapabilities.length === 0,
    missingCapabilities,
    versionOk,
  };
}
