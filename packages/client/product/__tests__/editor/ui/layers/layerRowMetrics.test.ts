/**
 * Where a layer row's content starts, in pixels.
 *
 * The numbers are asserted as literals as well as through the shell's own
 * constant — reading the rule back out of the same constant it is written from
 * would pass whatever that constant said.
 */
import { describe, expect, it } from 'vitest';
import { MENU_INDENT_PX } from '@/shared/app-shell';
import { layerRowIndent } from '@/features/editor/ui/layers/layerRowMetrics';

describe('layerRowIndent', () => {
  it('matches the flat menu inset at the root', () => {
    expect(layerRowIndent(0)).toBe(8);
    expect(layerRowIndent(0)).toBe(MENU_INDENT_PX);
  });

  it('adds one shell indent step per level below the root', () => {
    expect(layerRowIndent(1)).toBe(16);
    expect(layerRowIndent(2)).toBe(24);
    expect(layerRowIndent(3)).toBe(32);

    expect(layerRowIndent(1) - layerRowIndent(0)).toBe(MENU_INDENT_PX);
    expect(layerRowIndent(4) - layerRowIndent(3)).toBe(MENU_INDENT_PX);
  });

  it('never indents a row out past its own left edge', () => {
    expect(layerRowIndent(-1)).toBe(layerRowIndent(0));
  });
});
