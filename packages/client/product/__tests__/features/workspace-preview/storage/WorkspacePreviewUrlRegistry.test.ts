import { describe, expect, it, vi } from 'vitest';
import { WorkspacePreviewUrlRegistry } from '@/features/workspace-preview/storage/WorkspacePreviewUrlRegistry';

const asset = (byte: number) => ({
  bytes: new Uint8Array([byte]),
  mimeType: 'image/jpeg' as const,
});

describe('WorkspacePreviewUrlRegistry', () => {
  it('keeps an old object URL alive until its final consumer changes reference', () => {
    let nextUrl = 0;
    const createObjectUrl = vi.fn(() => `blob:preview-${++nextUrl}`);
    const revokeObjectUrl = vi.fn();
    const registry = new WorkspacePreviewUrlRegistry({
      createObjectUrl,
      revokeObjectUrl,
    });

    expect(registry.resolve('first', asset(1), 'card-a')).toBe(
      'blob:preview-1',
    );
    expect(registry.resolve('first', asset(1), 'card-b')).toBe(
      'blob:preview-1',
    );
    expect(registry.resolve('second', asset(2), 'card-a')).toBe(
      'blob:preview-2',
    );

    expect(revokeObjectUrl).not.toHaveBeenCalled();
    registry.release('card-b');

    expect(revokeObjectUrl).toHaveBeenCalledExactlyOnceWith('blob:preview-1');
    expect(registry.resolve('second', asset(2), 'card-b')).toBe(
      'blob:preview-2',
    );
    expect(createObjectUrl).toHaveBeenCalledTimes(2);
  });

  it('passes remote HTTPS references through without allocating an object URL', () => {
    const createObjectUrl = vi.fn();
    const revokeObjectUrl = vi.fn();
    const registry = new WorkspacePreviewUrlRegistry({
      createObjectUrl,
      revokeObjectUrl,
    });

    expect(
      registry.resolve(
        'https://cdn.example/previews/workspace.png',
        null,
        'card',
      ),
    ).toBe('https://cdn.example/previews/workspace.png');

    expect(createObjectUrl).not.toHaveBeenCalled();
    registry.release('card');
    expect(revokeObjectUrl).not.toHaveBeenCalled();
  });
});
