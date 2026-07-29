/**
 * Unit test for the shared workspace-gradient util — the deterministic per-id
 * hue + the `bg.png`-backed preview style. Shared by workspace previews and the
 * variables card so both use the SAME branded gradient.
 */
import { describe, expect, it } from 'vitest';
import { hueFor, previewStyle } from '@/shared/utils/workspaceGradient';

describe('workspaceGradient', () => {
  it('hueFor is deterministic and within [0, 359]', () => {
    const a = hueFor('variables');
    const b = hueFor('variables');
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(359);
  });

  it('hueFor differs across distinct ids (no constant)', () => {
    const hues = new Set(
      ['a', 'workspace-1', 'workspace-2', 'variables'].map(hueFor),
    );
    expect(hues.size).toBeGreaterThan(1);
  });

  it('previewStyle hue-rotates by the id hue and keeps the cover background', () => {
    const style = previewStyle('variables');
    expect(style.filter).toBe(`hue-rotate(${hueFor('variables')}deg)`);
    expect(style.backgroundSize).toBe('cover');
    expect(style.backgroundPosition).toBe('center');
    expect(style.backgroundImage).toContain('url(');
  });
});
