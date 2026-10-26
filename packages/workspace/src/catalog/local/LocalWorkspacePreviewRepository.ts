import * as Y from 'yjs';
import type { KeyedValueStore } from '../../persistence/KeyedValueStore';
import {
  decodeWorkspacePreviewManifest,
  parseWorkspacePreviewLease,
} from '../../preview/previewCodec';
import type {
  WorkspacePreviewAsset,
  WorkspacePreviewLease,
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
} from '../../preview/types';
import type { ThumbnailReference, WorkspaceId } from '../types';
import { onlyPagePreviewInvalidations } from '../catalogKeys';

const LOCAL_REFERENCE_PREFIX = 'local-workspace-preview:';
const ASSET_KEY_PREFIX = 'workspace-preview-asset:';
const AUTHORITY_KEY_PREFIX = 'workspace-preview-authority:';

export interface LocalWorkspacePreviewRepositoryOptions {
  ydoc: Y.Doc;
  values: KeyedValueStore;
  previews: Y.Map<unknown>;
  generateId: () => string;
  leaseNamespace: string;
  assertActive: () => void;
}

/** Local manifest/asset adapter; WorkspaceCatalog is the sole construction boundary. */
export class LocalWorkspacePreviewRepository implements WorkspacePreviewRepository {
  private readonly ydoc: Y.Doc;
  private readonly values: KeyedValueStore;
  private readonly previews: Y.Map<unknown>;
  private readonly generateId: () => string;
  private readonly leaseNamespace: string;
  private readonly assertActive: () => void;

  constructor(options: LocalWorkspacePreviewRepositoryOptions) {
    this.ydoc = options.ydoc;
    this.values = options.values;
    this.previews = options.previews;
    this.generateId = options.generateId;
    assertNonEmptyString(options.leaseNamespace, 'lease namespace');
    this.leaseNamespace = options.leaseNamespace;
    this.assertActive = options.assertActive;
  }

  async getManifest(
    workspaceId: WorkspaceId,
    at: number,
  ): Promise<WorkspacePreviewManifest | null> {
    const [manifest] = await this.getManifests([workspaceId], at);
    return manifest ?? null;
  }

  /**
   * Read many manifests in one transaction.
   *
   * Reading is PURE: an expired lease is normalized in memory and never written
   * back. Persisting that normalization would make a collection screen issue a
   * readwrite transaction per card and publish a revision bump that invalidates
   * the very query doing the reading. Nothing depends on the write either —
   * `beginGeneration` re-checks lease expiry inside its own transaction, so a
   * stale `generating` record on disk cannot block a capture.
   */
  async getManifests(
    workspaceIds: readonly WorkspaceId[],
    at: number,
  ): Promise<(WorkspacePreviewManifest | null)[]> {
    this.assertActive();
    assertTimestamp(at, 'at');
    const raw = await this.values.getMany<unknown>(
      workspaceIds.map((workspaceId) => authorityKey(workspaceId)),
    );
    return raw.map((value) =>
      value === undefined
        ? null
        : normalizeExpiredLease(decodeWorkspacePreviewManifest(value), at),
    );
  }

  async readAsset(
    reference: ThumbnailReference,
  ): Promise<WorkspacePreviewAsset | null> {
    this.assertActive();
    const key = assetKeyFromReference(reference);
    if (!key) return null;
    const value = await this.values.get<unknown>(key);
    if (!(value instanceof Uint8Array)) return null;
    return { bytes: new Uint8Array(value), mimeType: 'image/jpeg' };
  }

  async markStale(input: {
    workspaceId: WorkspaceId;
    sourceRevision: string;
    firstPageId: string | null;
    rendererVersion: string;
    preset: 'workspace-card-v1';
    width: number;
    height: number;
    at: number;
  }): Promise<WorkspacePreviewManifest> {
    this.assertActive();
    const result = await this.updateAuthority(input.workspaceId, (current) => {
      const existing = current
        ? normalizeExpiredLease(current, input.at)
        : null;
      // The version includes the baked background. A previous appearance's
      // asset must not be relabelled as the new version while it is repaired.
      const appearanceChanged =
        existing !== null && existing.rendererVersion !== input.rendererVersion;
      const obsoleteReference = appearanceChanged ? existing.reference : null;
      if (existing && samePreviewTarget(existing, input)) {
        return {
          manifest: existing,
          result: {
            manifest: existing,
            changed: existing !== current,
            obsoleteReference,
          },
        };
      }
      const next = decodeWorkspacePreviewManifest({
        workspaceId: input.workspaceId,
        preset: input.preset,
        rendererVersion: input.rendererVersion,
        width: input.width,
        height: input.height,
        targetRevision: input.sourceRevision,
        renderedRevision: existing?.renderedRevision ?? null,
        firstPageId: input.firstPageId,
        reference: appearanceChanged ? null : (existing?.reference ?? null),
        status: 'stale',
        generatedAt: existing?.generatedAt ?? null,
        lastFailureAt: existing?.lastFailureAt ?? null,
        lease: null,
      });
      return {
        manifest: next,
        result: { manifest: next, changed: true, obsoleteReference },
      };
    });
    if (result.changed) this.emitInvalidation(input.workspaceId);
    const obsoleteAssetKey = result.obsoleteReference
      ? assetKeyFromReference(result.obsoleteReference)
      : null;
    if (obsoleteAssetKey) {
      await this.values.delete(obsoleteAssetKey).catch(() => undefined);
    }
    return result.manifest;
  }

  async beginGeneration(input: {
    workspaceId: WorkspaceId;
    sourceRevision: string;
    firstPageId: string | null;
    at: number;
    leaseMs: number;
  }): Promise<WorkspacePreviewLease | null> {
    this.assertActive();
    assertTimestamp(input.at, 'at');
    assertDuration(input.leaseMs);
    assertNonEmptyString(input.sourceRevision, 'sourceRevision');
    if (input.firstPageId !== null) {
      assertNonEmptyString(input.firstPageId, 'firstPageId');
    }
    const expiresAt = input.at + input.leaseMs;
    assertTimestamp(expiresAt, 'expiresAt');
    const result = await this.updateAuthority(input.workspaceId, (current) => {
      const existing = current;
      if (
        !existing ||
        existing.targetRevision !== input.sourceRevision ||
        existing.firstPageId !== input.firstPageId
      ) {
        return { manifest: existing ?? undefined, result: null };
      }
      if (
        existing.status === 'generating' &&
        existing.lease !== null &&
        existing.lease.expiresAt > input.at
      ) {
        return { manifest: existing ?? undefined, result: null };
      }
      if (
        existing.status === 'fresh' &&
        existing.renderedRevision === input.sourceRevision
      ) {
        return { manifest: existing ?? undefined, result: null };
      }
      const lease: WorkspacePreviewLease = {
        id: generatedLeaseId(this.leaseNamespace, this.generateId),
        workspaceId: input.workspaceId,
        sourceRevision: input.sourceRevision,
        firstPageId: input.firstPageId,
        expiresAt,
      };
      const next = decodeWorkspacePreviewManifest({
        ...existing,
        status: 'generating',
        lease,
      });
      return { manifest: next, result: { manifest: next, lease } };
    });
    if (!result) return null;
    this.emitInvalidation(input.workspaceId);
    return result.lease;
  }

  async commitGeneration(input: {
    lease: WorkspacePreviewLease;
    asset: WorkspacePreviewAsset;
    at: number;
  }): Promise<WorkspacePreviewManifest | null> {
    this.assertActive();
    assertLease(input.lease);
    assertTimestamp(input.at, 'at');
    if (
      input.asset.mimeType !== 'image/jpeg' ||
      !(input.asset.bytes instanceof Uint8Array)
    ) {
      throw new TypeError(
        'Workspace preview assets must be JPEG Uint8Array bytes',
      );
    }

    const reference = localReference(input.lease);
    const assetKey = localAssetKey(input.lease);
    await this.values.put(assetKey, new Uint8Array(input.asset.bytes));

    const result = await this.updateAuthority(
      input.lease.workspaceId,
      (current) => {
        if (!canSettleLease(current, input.lease, input.at)) {
          return { manifest: current ?? undefined, result: null };
        }
        const manifest = decodeWorkspacePreviewManifest({
          ...current,
          renderedRevision: input.lease.sourceRevision,
          firstPageId: input.lease.firstPageId,
          reference,
          status: 'fresh',
          generatedAt: input.at,
          lastFailureAt: null,
          lease: null,
        });
        return {
          manifest,
          result: { manifest, oldReference: current.reference },
        };
      },
    );

    if (result === null) {
      await this.values.delete(assetKey).catch(() => undefined);
      return null;
    }
    this.emitInvalidation(input.lease.workspaceId);
    const staleAssetKey = result.oldReference
      ? assetKeyFromReference(result.oldReference)
      : null;
    if (staleAssetKey && staleAssetKey !== assetKey) {
      await this.values.delete(staleAssetKey).catch(() => undefined);
    }
    return result.manifest;
  }

  async failGeneration(input: {
    lease: WorkspacePreviewLease;
    at: number;
  }): Promise<WorkspacePreviewManifest | null> {
    this.assertActive();
    assertLease(input.lease);
    assertTimestamp(input.at, 'at');
    const failed = await this.updateAuthority(
      input.lease.workspaceId,
      (current) => {
        if (!canSettleLease(current, input.lease, input.at)) {
          return { manifest: current ?? undefined, result: null };
        }
        const manifest = decodeWorkspacePreviewManifest({
          ...current,
          status: 'failed',
          lastFailureAt: input.at,
          lease: null,
        });
        return { manifest, result: manifest };
      },
    );
    if (failed) this.emitInvalidation(input.lease.workspaceId);
    return failed;
  }

  subscribe(listener: () => void): () => void {
    this.assertActive();
    const observer = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      if (onlyPagePreviewInvalidations(events, this.previews)) return;
      listener();
    };
    this.previews.observeDeep(observer);
    return () => this.previews.unobserveDeep(observer);
  }

  private async updateAuthority<Result>(
    workspaceId: WorkspaceId,
    update: (current: WorkspacePreviewManifest | null) => {
      manifest: WorkspacePreviewManifest | undefined;
      result: Result;
    },
  ): Promise<Result> {
    return this.values.update<WorkspacePreviewManifest, Result>(
      authorityKey(workspaceId),
      (raw) => {
        const current = raw ? decodeWorkspacePreviewManifest(raw) : null;
        const next = update(current);
        return {
          value: next.manifest
            ? decodeWorkspacePreviewManifest(next.manifest)
            : undefined,
          result: next.result,
        };
      },
    );
  }

  private emitInvalidation(workspaceId: WorkspaceId): void {
    this.ydoc.transact(() => {
      const previous = this.previews.get(workspaceId);
      this.previews.set(
        workspaceId,
        typeof previous === 'number' ? previous + 1 : 1,
      );
    }, this);
  }
}

function canSettleLease(
  manifest: WorkspacePreviewManifest | null,
  lease: WorkspacePreviewLease,
  at: number,
): manifest is WorkspacePreviewManifest {
  return (
    manifest !== null &&
    manifest.status === 'generating' &&
    manifest.targetRevision === lease.sourceRevision &&
    manifest.lease !== null &&
    sameLease(manifest.lease, lease) &&
    manifest.lease.expiresAt > at
  );
}

function normalizeExpiredLease(
  manifest: WorkspacePreviewManifest,
  at: number,
): WorkspacePreviewManifest {
  if (
    manifest.status !== 'generating' ||
    manifest.lease === null ||
    manifest.lease.expiresAt > at
  ) {
    return manifest;
  }
  return decodeWorkspacePreviewManifest({
    ...manifest,
    status: 'stale',
    lease: null,
  });
}

function sameLease(
  left: WorkspacePreviewLease,
  right: WorkspacePreviewLease,
): boolean {
  return (
    left.id === right.id &&
    left.workspaceId === right.workspaceId &&
    left.sourceRevision === right.sourceRevision &&
    left.firstPageId === right.firstPageId &&
    left.expiresAt === right.expiresAt
  );
}

function samePreviewTarget(
  manifest: WorkspacePreviewManifest,
  input: {
    sourceRevision: string;
    firstPageId: string | null;
    rendererVersion: string;
    preset: 'workspace-card-v1';
    width: number;
    height: number;
  },
): boolean {
  return (
    manifest.targetRevision === input.sourceRevision &&
    manifest.firstPageId === input.firstPageId &&
    manifest.rendererVersion === input.rendererVersion &&
    manifest.preset === input.preset &&
    manifest.width === input.width &&
    manifest.height === input.height
  );
}

function localReference(lease: WorkspacePreviewLease): ThumbnailReference {
  return `${LOCAL_REFERENCE_PREFIX}${lease.workspaceId}:${lease.sourceRevision}:${lease.id}`;
}

function localAssetKey(lease: WorkspacePreviewLease): string {
  return `${ASSET_KEY_PREFIX}${lease.workspaceId}:${lease.sourceRevision}:${lease.id}`;
}

function assetKeyFromReference(reference: ThumbnailReference): string | null {
  if (!reference.startsWith(LOCAL_REFERENCE_PREFIX)) return null;
  return `${ASSET_KEY_PREFIX}${reference.slice(LOCAL_REFERENCE_PREFIX.length)}`;
}

function authorityKey(workspaceId: WorkspaceId): string {
  return `${AUTHORITY_KEY_PREFIX}${workspaceId}`;
}

function generatedLeaseId(namespace: string, generateId: () => string): string {
  const id = generateId();
  assertNonEmptyString(id, 'lease ID');
  return `${namespace}:${id}`;
}

function assertLease(lease: WorkspacePreviewLease): void {
  parseWorkspacePreviewLease(lease, lease.workspaceId);
}

function assertNonEmptyString(
  value: unknown,
  name: string,
): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function assertTimestamp(
  value: unknown,
  name: string,
): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`${name} must be a finite non-negative timestamp`);
  }
}

function assertDuration(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError('leaseMs must be a finite non-negative duration');
  }
}
