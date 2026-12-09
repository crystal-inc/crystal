import * as Y from 'yjs';
import { WORKSPACE_PREVIEW_MAX_ASSET_BYTES } from '@repo/api-contracts';
import type { KeyedValueStore } from '../../persistence/KeyedValueStore';
import {
  PAGE_PREVIEW_HEIGHT,
  PAGE_PREVIEW_PRESET,
  PAGE_PREVIEW_WIDTH,
  type PagePreviewReader,
  type PagePreviewRecord,
  type PagePreviewWriter,
} from '../../preview/pagePreviewTypes';
import type { WorkspacePreviewAsset } from '../../preview/types';
import {
  pagePreviewInvalidationKey,
  pagePreviewInvalidationWorkspace,
} from '../catalogKeys';
import type { ThumbnailReference, WorkspaceId } from '../types';

const LOCAL_REFERENCE_PREFIX = 'local-page-preview:';
const ASSET_KEY_PREFIX = 'page-preview-asset:';
const INDEX_KEY_PREFIX = 'page-preview-index:';

/** One file's page records, keyed by page id: one read lists them, one CAS commits one. */
type PagePreviewIndex = Record<string, PagePreviewRecord>;

export interface LocalPagePreviewRepositoryOptions {
  ydoc: Y.Doc;
  values: KeyedValueStore;
  previews: Y.Map<unknown>;
  /** A fresh token per commit, so no two commits ever share an asset key. */
  generateToken: () => string;
  assertActive: () => void;
}

/**
 * Page previews of a local library, stored beside its file previews. The
 * catalog is the sole construction boundary; the Free worker writes through
 * `commit` / `retain` and the page picker reads through `list` / `readAsset`.
 */
export class LocalPagePreviewRepository
  implements PagePreviewReader, PagePreviewWriter
{
  private readonly ydoc: Y.Doc;
  private readonly values: KeyedValueStore;
  private readonly previews: Y.Map<unknown>;
  private readonly generateToken: () => string;
  private readonly assertActive: () => void;

  constructor(options: LocalPagePreviewRepositoryOptions) {
    this.ydoc = options.ydoc;
    this.values = options.values;
    this.previews = options.previews;
    this.generateToken = options.generateToken;
    this.assertActive = options.assertActive;
  }

  async list(workspaceId: WorkspaceId): Promise<readonly PagePreviewRecord[]> {
    this.assertActive();
    const index = decodeIndex(
      await this.values.get<unknown>(indexKey(workspaceId)),
      workspaceId,
    );
    return Object.values(index);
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

  async commit(input: {
    workspaceId: WorkspaceId;
    pageId: string;
    expected: string | null;
    fingerprint: string;
    incomplete: boolean;
    asset: WorkspacePreviewAsset;
    at: number;
  }): Promise<PagePreviewRecord | null> {
    this.assertActive();
    assertNonEmptyString(input.pageId, 'pageId');
    assertNonEmptyString(input.fingerprint, 'fingerprint');
    if (input.expected !== null) {
      assertNonEmptyString(input.expected, 'expected');
    }
    assertTimestamp(input.at);
    assertAsset(input.asset);

    // Cheap refusal before any bytes are written; the CAS below re-checks.
    const before = (await this.list(input.workspaceId)).find(
      (record) => record.pageId === input.pageId,
    );
    if ((before?.fingerprint ?? null) !== input.expected) return null;

    const token = this.generateToken();
    assertNonEmptyString(token, 'commit token');
    const record: PagePreviewRecord = {
      workspaceId: input.workspaceId,
      pageId: input.pageId,
      preset: PAGE_PREVIEW_PRESET,
      fingerprint: input.fingerprint,
      reference: localReference(
        input.workspaceId,
        input.pageId,
        input.fingerprint,
        token,
      ),
      width: PAGE_PREVIEW_WIDTH,
      height: PAGE_PREVIEW_HEIGHT,
      incomplete: input.incomplete === true,
      renderedAt: input.at,
    };
    const assetKey = assetKeyFromReference(record.reference)!;
    // The bytes land first so a committed record never names a missing asset.
    // The key is this commit's own, so a refused commit deletes only its own
    // bytes and can never touch the bytes of a concurrent winner.
    await this.values.put(assetKey, new Uint8Array(input.asset.bytes));

    const replaced = await this.values.update<
      PagePreviewIndex,
      { committed: boolean; previous: PagePreviewRecord | null }
    >(indexKey(input.workspaceId), (raw) => {
      const index = decodeIndex(raw, input.workspaceId);
      const current = index[input.pageId] ?? null;
      if ((current?.fingerprint ?? null) !== input.expected) {
        return { value: raw, result: { committed: false, previous: null } };
      }
      return {
        value: { ...index, [input.pageId]: record },
        result: { committed: true, previous: current },
      };
    });

    if (!replaced.committed) {
      await this.deleteAsset(record.reference);
      return null;
    }
    if (replaced.previous) await this.deleteAsset(replaced.previous.reference);
    this.emitInvalidation(input.workspaceId);
    return record;
  }

  async retain(
    workspaceId: WorkspaceId,
    pageIds: readonly string[],
  ): Promise<void> {
    this.assertActive();
    const keep = new Set(pageIds);
    await this.drop(workspaceId, (pageId) => !keep.has(pageId));
  }

  async remove(workspaceId: WorkspaceId, pageId: string): Promise<void> {
    this.assertActive();
    assertNonEmptyString(pageId, 'pageId');
    await this.drop(workspaceId, (candidate) => candidate === pageId);
  }

  /** Deletes, in one compare-and-swap, the records `dropped` names, then their pictures. */
  private async drop(
    workspaceId: WorkspaceId,
    dropped: (pageId: string) => boolean,
  ): Promise<void> {
    const removed = await this.values.update<
      PagePreviewIndex,
      PagePreviewRecord[]
    >(indexKey(workspaceId), (raw) => {
      const index = decodeIndex(raw, workspaceId);
      const kept: PagePreviewIndex = {};
      const gone: PagePreviewRecord[] = [];
      for (const [pageId, record] of Object.entries(index)) {
        if (dropped(pageId)) gone.push(record);
        else kept[pageId] = record;
      }
      if (gone.length === 0) return { value: raw, result: [] };
      return {
        value: Object.keys(kept).length === 0 ? undefined : kept,
        result: gone,
      };
    });
    if (removed.length === 0) return;
    await Promise.all(
      removed.map((record) => this.deleteAsset(record.reference)),
    );
    this.emitInvalidation(workspaceId);
  }

  subscribe(listener: (workspaceId: WorkspaceId) => void): () => void {
    this.assertActive();
    const observer = (event: Y.YMapEvent<unknown>) => {
      for (const key of event.keysChanged) {
        const workspaceId = pagePreviewInvalidationWorkspace(key);
        if (workspaceId !== null) listener(workspaceId);
      }
    };
    this.previews.observe(observer);
    return () => this.previews.unobserve(observer);
  }

  private async deleteAsset(reference: ThumbnailReference): Promise<void> {
    const key = assetKeyFromReference(reference);
    if (key) await this.values.delete(key).catch(() => undefined);
  }

  private emitInvalidation(workspaceId: WorkspaceId): void {
    const key = pagePreviewInvalidationKey(workspaceId);
    this.ydoc.transact(() => {
      const previous = this.previews.get(key);
      this.previews.set(key, typeof previous === 'number' ? previous + 1 : 1);
    }, this);
  }
}

/**
 * Stored values are untrusted (another build, a damaged copy): an entry that
 * does not decode as a record of this file and page is dropped, never thrown.
 */
function decodeIndex(raw: unknown, workspaceId: WorkspaceId): PagePreviewIndex {
  if (!isPlainObject(raw)) return {};
  const index: PagePreviewIndex = {};
  for (const [pageId, value] of Object.entries(raw)) {
    const record = decodeRecord(value, workspaceId, pageId);
    if (record) index[pageId] = record;
  }
  return index;
}

function decodeRecord(
  value: unknown,
  workspaceId: WorkspaceId,
  pageId: string,
): PagePreviewRecord | null {
  if (!isPlainObject(value)) return null;
  const { fingerprint, reference, incomplete, renderedAt } = value;
  if (
    value.workspaceId !== workspaceId ||
    value.pageId !== pageId ||
    value.preset !== PAGE_PREVIEW_PRESET ||
    value.width !== PAGE_PREVIEW_WIDTH ||
    value.height !== PAGE_PREVIEW_HEIGHT ||
    typeof fingerprint !== 'string' ||
    fingerprint.length === 0 ||
    typeof reference !== 'string' ||
    !isLocalReferenceOf(reference, workspaceId, pageId, fingerprint) ||
    typeof incomplete !== 'boolean' ||
    typeof renderedAt !== 'number' ||
    !Number.isFinite(renderedAt) ||
    renderedAt < 0
  ) {
    return null;
  }
  return {
    workspaceId,
    pageId,
    preset: PAGE_PREVIEW_PRESET,
    fingerprint,
    reference,
    width: PAGE_PREVIEW_WIDTH,
    height: PAGE_PREVIEW_HEIGHT,
    incomplete,
    renderedAt,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function localReference(
  workspaceId: WorkspaceId,
  pageId: string,
  fingerprint: string,
  token: string,
): ThumbnailReference {
  return `${referenceStem(workspaceId, pageId, fingerprint)}${token}`;
}

function referenceStem(
  workspaceId: WorkspaceId,
  pageId: string,
  fingerprint: string,
): string {
  return `${LOCAL_REFERENCE_PREFIX}${workspaceId}:${pageId}:${fingerprint}:`;
}

/** The reference the ids derive, followed by a non-empty commit token. */
function isLocalReferenceOf(
  reference: string,
  workspaceId: WorkspaceId,
  pageId: string,
  fingerprint: string,
): boolean {
  const stem = referenceStem(workspaceId, pageId, fingerprint);
  return reference.startsWith(stem) && reference.length > stem.length;
}

function assetKeyFromReference(reference: ThumbnailReference): string | null {
  if (!reference.startsWith(LOCAL_REFERENCE_PREFIX)) return null;
  return `${ASSET_KEY_PREFIX}${reference.slice(LOCAL_REFERENCE_PREFIX.length)}`;
}

function indexKey(workspaceId: WorkspaceId): string {
  return `${INDEX_KEY_PREFIX}${workspaceId}`;
}

function assertAsset(asset: WorkspacePreviewAsset): void {
  if (
    asset?.mimeType !== 'image/jpeg' ||
    !(asset.bytes instanceof Uint8Array)
  ) {
    throw new TypeError('Page preview assets must be JPEG Uint8Array bytes');
  }
  if (asset.bytes.byteLength > WORKSPACE_PREVIEW_MAX_ASSET_BYTES) {
    throw new RangeError(
      `Page preview assets must be at most ${WORKSPACE_PREVIEW_MAX_ASSET_BYTES} bytes`,
    );
  }
}

function assertNonEmptyString(
  value: unknown,
  name: string,
): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function assertTimestamp(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError('at must be a finite non-negative timestamp');
  }
}
