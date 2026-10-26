import {
  PAGE_PREVIEW_RECORDS_MAX,
  pagePreviewRecordSchema,
  workspacePreviewAssetSchema,
} from '@repo/api-contracts';
import { decodeWorkspacePreviewAssetBytes } from '../../preview/previewCodec';
import type {
  PagePreviewReader,
  PagePreviewRecord,
} from '../../preview/pagePreviewTypes';
import type { WorkspacePreviewAsset } from '../../preview/types';
import type { ThumbnailReference, WorkspaceId } from '../types';
import { isTransportNotFound } from './transportErrors';

/** The account-bound authenticated `catalog.pagePreviews` transport, supplied by the host. */
export interface HostedPagePreviewClient {
  list(input: { workspaceId: string }): Promise<unknown>;
  readAsset(input: { reference: string }): Promise<unknown>;
}

/**
 * Reads the page previews the server renders. A hosted client never writes
 * them. A response that is not a valid record list for the requested file
 * reads as no previews, so the page picker falls back to its placeholders
 * rather than failing; an asset that is not valid JPEG bytes reads as absent.
 */
export class HostedPagePreviewRepository implements PagePreviewReader {
  private readonly listeners = new Set<(workspaceId: WorkspaceId) => void>();
  private readonly client: HostedPagePreviewClient;
  private readonly assertActive: () => void;

  constructor(
    client: HostedPagePreviewClient,
    options: { assertActive(): void },
  ) {
    this.client = client;
    this.assertActive = options.assertActive;
  }

  async list(workspaceId: WorkspaceId): Promise<readonly PagePreviewRecord[]> {
    this.assertActive();
    const raw = await this.client
      .list({ workspaceId })
      .catch((error: unknown) => {
        if (isTransportNotFound(error)) return [];
        throw error;
      });
    this.assertActive();
    if (!Array.isArray(raw) || raw.length > PAGE_PREVIEW_RECORDS_MAX)
      return [];
    const records: PagePreviewRecord[] = [];
    for (const value of raw) {
      const parsed = pagePreviewRecordSchema.safeParse(value);
      if (!parsed.success || parsed.data.workspaceId !== workspaceId)
        return [];
      records.push({ ...parsed.data, workspaceId });
    }
    return records;
  }

  async readAsset(
    reference: ThumbnailReference,
  ): Promise<WorkspacePreviewAsset | null> {
    this.assertActive();
    const raw = await this.client
      .readAsset({ reference })
      .catch((error: unknown) => {
        if (isTransportNotFound(error)) return null;
        throw error;
      });
    this.assertActive();
    if (raw === null) return null;
    const parsed = workspacePreviewAssetSchema.safeParse(raw);
    if (!parsed.success) return null;
    return {
      bytes: decodeWorkspacePreviewAssetBytes(parsed.data.bytesBase64),
      mimeType: parsed.data.mimeType,
    };
  }

  subscribe(listener: (workspaceId: WorkspaceId) => void): () => void {
    this.assertActive();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Reports that the server's page records of `workspaceId` changed. */
  notify(workspaceId: WorkspaceId): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(workspaceId);
      } catch {
        /* One reader's failure must not hide the change from the others. */
      }
    }
  }
}
