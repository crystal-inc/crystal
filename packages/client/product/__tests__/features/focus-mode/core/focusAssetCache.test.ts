import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { HtmlExportLimitError } from '@repo/engine/html-export';
import { createHtmlExportResources } from '@/features/html-export/createHtmlExportResources';
import {
  beginFocusAssetSession,
  focusAssetCache,
} from '@/features/focus-mode/core/focusAssetCache';

// A 1×1 PNG.
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

describe('focusAssetCache', () => {
  let doc: WorkspaceDoc;
  beforeEach(async () => {
    doc = await WorkspaceTesting.open({ workspaceId: `assets-${Math.random()}` });
    doc.addImage('h1', PNG);
  });

  it('encodes an image once per workspace across serializations', () => {
    const getImage = vi.spyOn(doc, 'getImage');
    createHtmlExportResources(doc, { cache: focusAssetCache(doc) }).image!('h1');
    createHtmlExportResources(doc, { cache: focusAssetCache(doc) }).image!('h1');
    expect(getImage).toHaveBeenCalledTimes(1);
  });

  it('never caches a miss', () => {
    const resources = createHtmlExportResources(doc, {
      cache: focusAssetCache(doc),
    });
    expect(resources.image!('absent')).toBeNull();
    expect(focusAssetCache(doc).images.has('absent')).toBe(false);
  });

  it('a cache hit still charges its bytes against maxResourceBytes', () => {
    createHtmlExportResources(doc, { cache: focusAssetCache(doc) }).image!('h1');
    expect(() =>
      createHtmlExportResources(doc, {
        cache: focusAssetCache(doc),
        maxResourceBytes: 1,
      }).image!('h1'),
    ).toThrow(HtmlExportLimitError);
  });

  it('a new focus session re-resolves fonts but keeps images', () => {
    const cache = focusAssetCache(doc);
    cache.fonts.set('k', { sources: [], byteLength: 0 });
    cache.images.set('h', { dataUrl: 'data:,', byteLength: 0 });
    cache.imageSizes?.set('h', { width: 32, height: 24 });
    beginFocusAssetSession(doc);
    expect(cache.fonts.size).toBe(0);
    expect(cache.images.has('h')).toBe(true);
    expect(createHtmlExportResources(doc, { cache }).imageSize?.('h')).toEqual({ width: 32, height: 24 });
  });

  it('keeps one cache per document', async () => {
    const other = await WorkspaceTesting.open({ workspaceId: 'assets-other' });
    expect(focusAssetCache(other)).not.toBe(focusAssetCache(doc));
    expect(focusAssetCache(doc)).toBe(focusAssetCache(doc));
  });
});
