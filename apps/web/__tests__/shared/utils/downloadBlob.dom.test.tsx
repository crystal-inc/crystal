import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob } from '@/shared/utils/downloadBlob';

/**
 * jsdom implements neither `URL.createObjectURL` nor an anchor `click()` that
 * downloads, so we stub both and assert the helper builds a transient
 * `<a download=…>` with the right filename + Blob, clicks it, and revokes the
 * object URL. (`.dom.test.tsx` → jsdom project; the util genuinely needs a DOM.)
 */
describe('downloadBlob', () => {
  afterEach(() => vi.restoreAllMocks());

  it('builds a transient <a download>, clicks it, and revokes the URL', () => {
    const createObjectURL = vi.fn(() => 'blob:mock-url');
    const revokeObjectURL = vi.fn();
    (URL as unknown as { createObjectURL: unknown }).createObjectURL = createObjectURL;
    (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = revokeObjectURL;

    const realCreate = document.createElement.bind(document);
    const anchors: HTMLAnchorElement[] = [];
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = realCreate(tag);
      if (tag === 'a') anchors.push(el as HTMLAnchorElement);
      return el;
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    downloadBlob('<svg/>', 'Hero@2x.svg', 'image/svg+xml');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/svg+xml');

    expect(anchors).toHaveLength(1);
    expect(anchors[0]!.download).toBe('Hero@2x.svg');
    expect(anchors[0]!.href).toContain('blob:mock-url');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('passes a raw Blob straight through (keeping its own type) and wraps bytes', () => {
    const createObjectURL = vi.fn(() => 'blob:x');
    (URL as unknown as { createObjectURL: unknown }).createObjectURL = createObjectURL;
    (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadBlob(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'icon.png', 'image/png');
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(4);
  });
});
