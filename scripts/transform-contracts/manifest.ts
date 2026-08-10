export type TransformContractProvenance = 'measured' | 'owner-decided';

export interface DedicatedFixtureTarget {
  readonly kind: 'fixture';
  readonly path: string;
}

export interface FileSliceTarget {
  readonly kind: 'slice';
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
}

export type TransformContractTarget = DedicatedFixtureTarget | FileSliceTarget;

export interface TransformContractManifestEntry {
  readonly id: string;
  readonly provenance: TransformContractProvenance;
  readonly decisionSource: string;
  readonly inputs: readonly TransformContractTarget[];
  readonly outputs: readonly TransformContractTarget[];
}

export const transformContractManifest =
  [] satisfies readonly TransformContractManifestEntry[];
