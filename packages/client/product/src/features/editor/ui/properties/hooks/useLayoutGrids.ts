import { useMemo } from 'react';
import { getParentingConfig, type LayoutGrid, type LayoutGridPattern } from '@repo/engine/nodes';
import { getNodeLayoutGrids } from '@repo/engine/layout';
import type { RGBA } from '@repo/paint';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { setLayoutGrids } from '@/features/editor/core/operations/setLayoutGrids';
import { reportOpFailure } from '@/features/editor/core/operations/reportOpFailure';

/** Default overlay tint — red at 10% alpha (the conventional layout-grid color). */
const DEFAULT_GRID_COLOR: RGBA = { r: 1, g: 0, b: 0, a: 0.1 };

/** A sensible starting grid per pattern (columns defaults to a 12-column layout). */
function makeDefaultGrid(pattern: LayoutGridPattern): LayoutGrid {
  const color = { ...DEFAULT_GRID_COLOR };
  if (pattern === 'grid') {
    return { pattern, visible: true, color, count: 0, size: 8, gutter: 0, margin: 0, alignment: 'stretch' };
  }
  return {
    pattern,
    visible: true,
    color,
    count: pattern === 'columns' ? 12 : 5,
    size: 100,
    gutter: 20,
    margin: 0,
    alignment: 'stretch',
  };
}

/**
 * Reactive layout-grid bindings for a selection.
 *
 * `canEditGrids` self-gates the section: layout grids are a frame-level overlay,
 * so it only shows for a container (`getParentingConfig(node).acceptsChildren` —
 * frame / section). The list + every mutator operate on the PRIMARY selected node
 * (`ids[0]`), matching the whole-array-replace `setLayoutGrids` op; add / update /
 * remove / toggle each merge onto the current array, then write the whole thing.
 */
export function useLayoutGrids(ids: readonly string[]) {
  const nodeId = ids[0] ?? '';
  const node = useSceneNode(nodeId);

  const canEditGrids = !!node && getParentingConfig(node).acceptsChildren;
  const grids = useMemo(() => (node ? getNodeLayoutGrids(node) : []), [node]);

  const write = (next: LayoutGrid[]) => {
    if (!nodeId) return;
    reportOpFailure(setLayoutGrids({ nodeId, grids: next }), 'Update layout grids');
  };

  return {
    canEditGrids,
    grids,
    addGrid: (pattern: LayoutGridPattern) => write([...grids, makeDefaultGrid(pattern)]),
    updateGrid: (index: number, patch: Partial<LayoutGrid>) =>
      write(grids.map((g, i) => (i === index ? { ...g, ...patch } : g))),
    removeGrid: (index: number) => write(grids.filter((_, i) => i !== index)),
    toggleGridVisible: (index: number) =>
      write(grids.map((g, i) => (i === index ? { ...g, visible: !g.visible } : g))),
  };
}
