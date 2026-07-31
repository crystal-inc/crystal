import type { ThumbnailReference, WorkspaceId } from '../catalog/types';
import type {
  WorkspacePreviewLease,
  WorkspacePreviewManifest,
  WorkspacePreviewStatus,
} from './types';

const PRESET = 'workspace-card-v1' as const;
const STATUSES = new Set<WorkspacePreviewStatus>([
  'fresh',
  'stale',
  'generating',
  'failed',
]);

export class WorkspacePreviewCodecError extends TypeError {
  constructor(message: string) {
    super(`Invalid workspace preview manifest: ${message}`);
    this.name = 'WorkspacePreviewCodecError';
  }
}

export function encodeWorkspacePreviewManifest(
  manifest: WorkspacePreviewManifest,
): WorkspacePreviewManifest {
  return decodeWorkspacePreviewManifest(manifest);
}

export function decodeWorkspacePreviewManifest(
  raw: unknown,
): WorkspacePreviewManifest {
  const record = requireRecord(raw);
  requireExactKeys(record, [
    'workspaceId',
    'preset',
    'rendererVersion',
    'width',
    'height',
    'targetRevision',
    'renderedRevision',
    'firstPageId',
    'reference',
    'status',
    'generatedAt',
    'lastFailureAt',
    'lease',
  ]);
  const workspaceId = requireNonEmptyString(record.workspaceId, 'workspaceId') as WorkspaceId;
  if (record.preset !== PRESET) {
    throw new WorkspacePreviewCodecError(`preset must be ${PRESET}`);
  }
  const status = requireStatus(record.status);
  const lease = requireNullableLease(record.lease, workspaceId);
  return {
    workspaceId,
    preset: PRESET,
    rendererVersion: requireNonEmptyString(record.rendererVersion, 'rendererVersion'),
    width: requireDimension(record.width, 'width'),
    height: requireDimension(record.height, 'height'),
    targetRevision: requireNullableNonEmptyString(record.targetRevision, 'targetRevision'),
    renderedRevision: requireNullableNonEmptyString(record.renderedRevision, 'renderedRevision'),
    firstPageId: requireNullableNonEmptyString(record.firstPageId, 'firstPageId'),
    reference: requireNullableNonEmptyString(record.reference, 'reference') as ThumbnailReference | null,
    status,
    generatedAt: requireNullableTimestamp(record.generatedAt, 'generatedAt'),
    lastFailureAt: requireNullableTimestamp(record.lastFailureAt, 'lastFailureAt'),
    lease,
  };
}

function requireNullableLease(
  value: unknown,
  workspaceId: WorkspaceId,
): WorkspacePreviewLease | null {
  if (value === null) return null;
  const record = requireRecord(value, 'lease');
  requireExactKeys(record, [
    'id',
    'workspaceId',
    'sourceRevision',
    'firstPageId',
    'expiresAt',
  ]);
  const leaseWorkspaceId = requireNonEmptyString(record.workspaceId, 'lease.workspaceId') as WorkspaceId;
  if (leaseWorkspaceId !== workspaceId) {
    throw new WorkspacePreviewCodecError('lease.workspaceId must match workspaceId');
  }
  return {
    id: requireNonEmptyString(record.id, 'lease.id'),
    workspaceId: leaseWorkspaceId,
    sourceRevision: requireNonEmptyString(record.sourceRevision, 'lease.sourceRevision'),
    firstPageId: requireNullableNonEmptyString(record.firstPageId, 'lease.firstPageId'),
    expiresAt: requireTimestamp(record.expiresAt, 'lease.expiresAt'),
  };
}

function requireStatus(value: unknown): WorkspacePreviewStatus {
  if (typeof value !== 'string' || !STATUSES.has(value as WorkspacePreviewStatus)) {
    throw new WorkspacePreviewCodecError('status is invalid');
  }
  return value as WorkspacePreviewStatus;
}

function requireRecord(
  value: unknown,
  name = 'manifest',
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new WorkspacePreviewCodecError(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function requireExactKeys(record: Record<string, unknown>, keys: readonly string[]): void {
  const actual = Object.keys(record).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new WorkspacePreviewCodecError('manifest has unexpected fields');
  }
}

function requireNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new WorkspacePreviewCodecError(`${name} must be a non-empty string`);
  }
  return value;
}

function requireNullableNonEmptyString(value: unknown, name: string): string | null {
  return value === null ? null : requireNonEmptyString(value, name);
}

function requireDimension(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new WorkspacePreviewCodecError(`${name} must be a positive integer`);
  }
  return value;
}

function requireTimestamp(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new WorkspacePreviewCodecError(`${name} must be a finite non-negative timestamp`);
  }
  return value;
}

function requireNullableTimestamp(value: unknown, name: string): number | null {
  return value === null ? null : requireTimestamp(value, name);
}
