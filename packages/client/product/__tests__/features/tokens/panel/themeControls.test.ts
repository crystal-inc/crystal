import { describe, expect, it } from 'vitest';
import type { TokenTheme, TokenThemeGroup } from '@repo/engine/tokens';
import { themeControlKind, themeHeaderLayout } from '@/features/tokens/panel/domain/themeControls';

function group(id: string, name: string, themeIds: string[]): TokenThemeGroup {
  return { id, name, themeIds };
}
function theme(id: string, name: string, groupId: string): TokenTheme {
  return { id, name, groupId, sets: [] };
}

describe('themeControlKind', () => {
  it('uses a segmented control up to three Themes and a select beyond', () => {
    expect(themeControlKind(1)).toBe('segmented');
    expect(themeControlKind(3)).toBe('segmented');
    expect(themeControlKind(4)).toBe('select');
  });
});

describe('themeHeaderLayout', () => {
  const themes = new Map([
    ['light', theme('light', 'Light', 'mode')],
    ['dark', theme('dark', 'Dark', 'mode')],
    ['acme', theme('acme', 'Acme', 'brand')],
    ['compact', theme('compact', 'Compact', 'density')],
    ['hc', theme('hc', 'High', 'contrast')],
  ]);

  it('has no rows without Themes', () => {
    expect(themeHeaderLayout([], themes, new Map())).toEqual({ kind: 'none' });
    expect(themeHeaderLayout([group('empty', 'Empty', [])], themes, new Map())).toEqual({ kind: 'none' });
  });

  it('lists one row per group with Themes, ignoring a stale active id', () => {
    const layout = themeHeaderLayout(
      [group('mode', 'Mode', ['light', 'dark']), group('empty', 'Empty', [])],
      themes,
      new Map([['mode', 'gone']]),
    );
    expect(layout).toEqual({
      kind: 'rows',
      rows: [
        {
          groupId: 'mode',
          name: 'Mode',
          themes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }],
          activeThemeId: null,
          control: 'segmented',
        },
      ],
    });
  });

  it('collapses four groups into a summary', () => {
    const layout = themeHeaderLayout(
      [
        group('mode', 'Mode', ['light', 'dark']),
        group('brand', 'Brand', ['acme']),
        group('density', 'Density', ['compact']),
        group('contrast', 'Contrast', ['hc']),
      ],
      themes,
      new Map([['mode', 'light'], ['brand', 'acme'], ['density', 'compact']]),
    );
    expect(layout.kind).toBe('summary');
    expect(layout.kind === 'summary' && layout.summary).toBe('Light · Acme · Compact · —');
  });
});
