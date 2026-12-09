import { base64ToBytes } from '@repo/shared';
import {
  requireExactKeys as requireExactKeysWith,
  requireNonEmptyString as requireNonEmptyStringWith,
  requireNullableNonEmptyString as requireNullableNonEmptyStringWith,
  requireNullableTimestamp as requireNullableTimestampWith,
  requirePositiveInteger,
  requireRecord as requireRecordWith,
  requireTimestamp as requireTimestampWith,
} from '../codec/primitives';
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
  const workspaceId = requireNonEmptyString(
    record.workspaceId,
    'workspaceId',
  ) as WorkspaceId;
  if (record.preset !== PRESET) {
    throw new WorkspacePreviewCodecError(`preset must be ${PRESET}`);
  }
  const status = requireStatus(record.status);
  const lease = requireNullableLease(record.lease, workspaceId);
  return {
    workspaceId,
    preset: PRESET,
    rendererVersion: requireNonEmptyString(
      record.rendererVersion,
      'rendererVersion',
    ),
    width: requireDimension(record.width, 'width'),
    height: requireDimension(record.height, 'height'),
    targetRevision: requireNullableNonEmptyString(
      record.targetRevision,
      'targetRevision',
    ),
    renderedRevision: requireNullableNonEmptyString(
      record.renderedRevision,
      'renderedRevision',
    ),
    firstPageId: requireNullableNonEmptyString(
      record.firstPageId,
      'firstPageId',
    ),
    reference: requireNullableNonEmptyString(
      record.reference,
      'reference',
    ) as ThumbnailReference | null,
    status,
    generatedAt: requireNullableTimestamp(record.generatedAt, 'generatedAt'),
    lastFailureAt: requireNullableTimestamp(
      record.lastFailureAt,
      'lastFailureAt',
    ),
    lease,
  };
}

/**
 * Parse a lease on its own — a caller holding one needs it validated without
 * inventing a manifest to wrap it in.
 */
export function parseWorkspacePreviewLease(
  value: unknown,
  workspaceId: WorkspaceId,
): WorkspacePreviewLease {
  const lease = requireNullableLease(value, workspaceId);
  if (lease === null)
    throw new WorkspacePreviewCodecError('lease must be present');
  return lease;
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
  const leaseWorkspaceId = requireNonEmptyString(
    record.workspaceId,
    'lease.workspaceId',
  ) as WorkspaceId;
  if (leaseWorkspaceId !== workspaceId) {
    throw new WorkspacePreviewCodecError(
      'lease.workspaceId must match workspaceId',
    );
  }
  return {
    id: requireNonEmptyString(record.id, 'lease.id'),
    workspaceId: leaseWorkspaceId,
    sourceRevision: requireNonEmptyString(
      record.sourceRevision,
      'lease.sourceRevision',
    ),
    firstPageId: requireNullableNonEmptyString(
      record.firstPageId,
      'lease.firstPageId',
    ),
    expiresAt: requireTimestamp(record.expiresAt, 'lease.expiresAt'),
  };
}

function requireStatus(value: unknown): WorkspacePreviewStatus {
  if (
    typeof value !== 'string' ||
    !STATUSES.has(value as WorkspacePreviewStatus)
  ) {
    throw new WorkspacePreviewCodecError('status is invalid');
  }
  return value as WorkspacePreviewStatus;
}

const fail = (message: string) => new WorkspacePreviewCodecError(message);

const requireRecord = (value: unknown, name = 'manifest') =>
  requireRecordWith(value, fail, name);
const requireExactKeys = (
  record: Record<string, unknown>,
  keys: readonly string[],
) => requireExactKeysWith(record, keys, fail);
const requireNonEmptyString = (value: unknown, name: string) =>
  requireNonEmptyStringWith(value, name, fail);
const requireNullableNonEmptyString = (value: unknown, name: string) =>
  requireNullableNonEmptyStringWith(value, name, fail);
const requireDimension = (value: unknown, name: string) =>
  requirePositiveInteger(value, name, fail);
const requireTimestamp = (value: unknown, name: string) =>
  requireTimestampWith(value, name, fail);
const requireNullableTimestamp = (value: unknown, name: string) =>
  requireNullableTimestampWith(value, name, fail);

/** A validated wire asset's base64 as the bytes it names. */
export function decodeWorkspacePreviewAssetBytes(
  bytesBase64: string,
): Uint8Array {
  return base64ToBytes(bytesBase64);
}
