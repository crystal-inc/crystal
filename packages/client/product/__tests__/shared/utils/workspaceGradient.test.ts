import { describe, expect, it } from 'vitest';
import { previewStyle } from '@/shared/utils/workspaceGradient';

describe('workspaceGradient', () => {
  it('keeps the grayscale preview deterministic for a stable id', () => {
    expect(previewStyle('workspace-1')).toEqual(
      previewStyle('workspace-1'),
    );
  });

  it('uses varied grayscale tones across workspace ids', () => {
    const filters = new Set(
      ['a', 'workspace-1', 'workspace-2', 'variables'].map(
        (id) => previewStyle(id).filter,
      ),
    );
    expect(filters.size).toBeGreaterThan(1);
    for (const filter of filters) {
      expect(filter).toContain('grayscale(1)');
    }
  });

  it('keeps the branded image fitted to the preview', () => {
    const style = previewStyle('variables');
    expect(style.backgroundSize).toBe('cover');
    expect(style.backgroundPosition).toBe('center');
    expect(style.backgroundImage).toContain('url(');
  });
});
