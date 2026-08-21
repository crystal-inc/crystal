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
  it('keeps a root row off its own left edge', () => {
    expect(layerRowIndent(0)).toBe(4);
    expect(layerRowIndent(0)).toBeGreaterThan(0);
  });

  it('spends less before the root than one level of nesting is worth', () => {
    // A root row indented by a full step would read as already nested.
    expect(layerRowIndent(0)).toBeLessThan(MENU_INDENT_PX);
  });

  it('adds one shell indent step per level below the root', () => {
    expect(layerRowIndent(1)).toBe(12);
    expect(layerRowIndent(2)).toBe(20);
    expect(layerRowIndent(3)).toBe(28);

    expect(layerRowIndent(1) - layerRowIndent(0)).toBe(MENU_INDENT_PX);
    expect(layerRowIndent(4) - layerRowIndent(3)).toBe(MENU_INDENT_PX);
  });

  it('never indents a row out past its own left edge', () => {
    expect(layerRowIndent(-1)).toBe(layerRowIndent(0));
  });
});
