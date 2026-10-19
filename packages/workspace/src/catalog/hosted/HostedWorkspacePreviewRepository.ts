import type {
  BeginPreviewGenerationInput,
  CommitPreviewGenerationInput,
  FailPreviewGenerationInput,
  GetPreviewManifestInput,
  GetPreviewManifestsInput,
  MarkPreviewStaleInput,
  ReadPreviewAssetInput,
  WorkspacePreviewAsset as WireAsset,
  WorkspacePreviewLease as WireLease,
  WorkspacePreviewManifest as WireManifest,
} from '@repo/api-contracts';
import { workspacePreviewAssetSchema } from '@repo/api-contracts';
import {
  decodeWorkspacePreviewManifest,
  parseWorkspacePreviewLease,
} from '../../preview/previewCodec';
import type {
  WorkspacePreviewRepository,
  WorkspacePreviewManifest,
} from '../../preview/types';
import type { WorkspaceId, ThumbnailReference } from '../types';

/** The account-bound authenticated catalog.previews transport, supplied by the host. */
export interface HostedWorkspacePreviewClient {
  getManifest(input: GetPreviewManifestInput): Promise<WireManifest | null>;
  getManifests(
    input: GetPreviewManifestsInput,
  ): Promise<(WireManifest | null)[]>;
  readAsset(input: ReadPreviewAssetInput): Promise<WireAsset | null>;
  markStale(input: MarkPreviewStaleInput): Promise<WireManifest>;
  beginGeneration(
    input: BeginPreviewGenerationInput,
  ): Promise<WireLease | null>;
  commitGeneration(
    input: CommitPreviewGenerationInput,
  ): Promise<WireManifest | null>;
  failGeneration(
    input: FailPreviewGenerationInput,
  ): Promise<WireManifest | null>;
}

interface HostedWorkspacePreviewOptions {
  client: HostedWorkspacePreviewClient;
  /** Host rejects responses belonging to a disposed account/session scope. */
  assertActive?: () => void;
  subscribe?: (listener: () => void) => () => void;
}

export class HostedWorkspacePreviewRepository implements WorkspacePreviewRepository {
  private readonly listeners = new Set<() => void>();
  private readonly options: HostedWorkspacePreviewOptions;
  constructor(options: HostedWorkspacePreviewOptions) {
    this.options = options;
  }
  private active() {
    this.options.assertActive?.();
  }
  private manifest(
    raw: WireManifest | null,
    id: WorkspaceId,
  ): WorkspacePreviewManifest | null {
    if (raw === null) return null;
    const value = decodeWorkspacePreviewManifest(raw);
    if (value.workspaceId !== id)
      throw new TypeError('Preview workspace mismatch');
    return value;
  }
  async getManifest(workspaceId: WorkspaceId, at: number) {
    this.active();
    const raw = await this.options.client.getManifest({ workspaceId, at });
    this.active();
    return this.manifest(raw, workspaceId);
  }
  async getManifests(workspaceIds: readonly WorkspaceId[], at: number) {
    this.active();
    const result: (WorkspacePreviewManifest | null)[] = [];
    for (let offset = 0; offset < workspaceIds.length; offset += 100) {
      const ids = workspaceIds.slice(offset, offset + 100);
      const raw = await this.options.client.getManifests({
        workspaceIds: [...ids],
        at,
      });
      this.active();
      if (raw.length !== ids.length)
        throw new TypeError('Preview batch length mismatch');
      result.push(
        ...raw.map((value, index) => this.manifest(value, ids[index]!)),
      );
    }
    return result;
  }
  async readAsset(reference: ThumbnailReference) {
    this.active();
    const raw = await this.options.client
      .readAsset({ reference })
      .catch((error: unknown) => {
        if (
          error !== null &&
          typeof error === 'object' &&
          'status' in error &&
          error.status === 404
        )
          return null;
        throw error;
      });
    this.active();
    if (raw === null) return null;
    const asset = workspacePreviewAssetSchema.parse(raw);
    return {
      bytes: Uint8Array.from(atob(asset.bytesBase64), (char) =>
        char.charCodeAt(0),
      ),
      mimeType: asset.mimeType,
    };
  }
  async markStale(
    input: Parameters<WorkspacePreviewRepository['markStale']>[0],
  ) {
    this.active();
    const raw = await this.options.client.markStale(input);
    this.active();
    const result = this.manifest(raw, input.workspaceId)!;
    this.emit();
    return result;
  }
  async beginGeneration(
    input: Parameters<WorkspacePreviewRepository['beginGeneration']>[0],
  ) {
    this.active();
    const raw = await this.options.client.beginGeneration(input);
    this.active();
    const result =
      raw === null ? null : parseWorkspacePreviewLease(raw, input.workspaceId);
    if (result) this.emit();
    return result;
  }
  async commitGeneration(
    input: Parameters<WorkspacePreviewRepository['commitGeneration']>[0],
  ) {
    this.active();
    let binary = '';
    for (const byte of input.asset.bytes) binary += String.fromCharCode(byte);
    const asset = workspacePreviewAssetSchema.parse({
      bytesBase64: btoa(binary),
      mimeType: input.asset.mimeType,
    });
    const raw = await this.options.client.commitGeneration({ ...input, asset });
    this.active();
    const result = this.manifest(raw, input.lease.workspaceId);
    if (result) this.emit();
    return result;
  }
  async failGeneration(
    input: Parameters<WorkspacePreviewRepository['failGeneration']>[0],
  ) {
    this.active();
    const raw = await this.options.client.failGeneration(input);
    this.active();
    const result = this.manifest(raw, input.lease.workspaceId);
    if (result) this.emit();
    return result;
  }
  subscribe(listener: () => void) {
    this.active();
    this.listeners.add(listener);
    const unsubscribe = this.options.subscribe?.(listener);
    return () => {
      this.listeners.delete(listener);
      unsubscribe?.();
    };
  }
  private emit() {
    for (const listener of this.listeners) listener();
  }
}
