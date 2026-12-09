import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  LayerDragController,
  type DropIntent,
} from '@/features/editor/core/utils/LayerDragController';

const ROW_HEIGHT = 28;

interface RowSpec {
  id: string;
  /** Omit for a leaf; `true` / `false` mirror the treeitem's `aria-expanded`. */
  expanded?: boolean;
}

/**
 * Build a flat layer list in the DOM and point `elementFromPoint` at it, so the
 * controller reads the same markup the panel renders: a `data-layer-id` wrapper
 * around a `role="treeitem"` that carries `aria-expanded`.
 */
function renderRows(rows: readonly RowSpec[]): void {
  document.body.innerHTML = '';
  rows.forEach((row, index) => {
    const wrapper = document.createElement('div');
    wrapper.setAttribute('data-layer-id', row.id);
    const item = document.createElement('div');
    item.setAttribute('role', 'treeitem');
    if (row.expanded !== undefined) {
      item.setAttribute('aria-expanded', String(row.expanded));
    }
    wrapper.appendChild(item);
    document.body.appendChild(wrapper);

    const top = index * ROW_HEIGHT;
    wrapper.getBoundingClientRect = () =>
      ({
        top,
        bottom: top + ROW_HEIGHT,
        height: ROW_HEIGHT,
        left: 0,
        right: 200,
        width: 200,
      }) as DOMRect;
  });

  document.elementFromPoint = (_x: number, y: number) => {
    const index = Math.floor(y / ROW_HEIGHT);
    return document.body.children[index] ?? null;
  };
}

/** Pointer y for a fractional position down the row at `index`. */
function rowY(index: number, zone: number): number {
  return index * ROW_HEIGHT + zone * ROW_HEIGHT;
}

describe('LayerDragController drop zones', () => {
  let intents: DropIntent[];
  let controller: LayerDragController;

  beforeEach(() => {
    intents = [];
    controller = new LayerDragController({
      nodeAcceptsChildren: (id) => id.startsWith('frame'),
      getNodeParentId: () => null,
      getDescendantIds: () => [],
      rowAttribute: 'data-layer-id',
      onIntentChange: (intent) => intents.push(intent),
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const lastIntent = (): DropIntent => intents[intents.length - 1] ?? null;

  it('offers into rather than after over the lower part of an EXPANDED container', () => {
    // The gap under an expanded frame's row is the frame's own first child, so
    // an `after` there would draw its line inside the frame and drop outside it.
    renderRows([
      { id: 'frame1', expanded: true },
      { id: 'child' },
      { id: 'rect' },
    ]);
    controller.start('rect');

    controller.move(10, rowY(0, 0.9));
    expect(lastIntent()).toEqual({ type: 'into', frameId: 'frame1' });
  });

  it('still offers after over a COLLAPSED container', () => {
    renderRows([{ id: 'frame1', expanded: false }, { id: 'rect' }]);
    controller.start('rect');

    controller.move(10, rowY(0, 0.9));
    expect(lastIntent()).toEqual({
      type: 'after',
      targetId: 'frame1',
      newParentId: null,
    });
  });

  it('still offers after over a container with no children at all', () => {
    renderRows([{ id: 'frame1' }, { id: 'rect' }]);
    controller.start('rect');

    controller.move(10, rowY(0, 0.9));
    expect(lastIntent()).toEqual({
      type: 'after',
      targetId: 'frame1',
      newParentId: null,
    });
  });

  it('keeps before on the top edge of an expanded container', () => {
    // The gap ABOVE a row is always at that row's own parent level, expanded
    // or not, so this half is unaffected.
    renderRows([
      { id: 'frame1', expanded: true },
      { id: 'child' },
      { id: 'rect' },
    ]);
    controller.start('rect');

    controller.move(10, rowY(0, 0.1));
    expect(lastIntent()).toEqual({
      type: 'before',
      targetId: 'frame1',
      newParentId: null,
    });
  });

  it('splits a leaf row in half between before and after', () => {
    renderRows([{ id: 'rect1' }, { id: 'rect2' }]);
    controller.start('rect2');

    controller.move(10, rowY(0, 0.3));
    expect(lastIntent()).toEqual({
      type: 'before',
      targetId: 'rect1',
      newParentId: null,
    });

    controller.move(10, rowY(0, 0.7));
    expect(lastIntent()).toEqual({
      type: 'after',
      targetId: 'rect1',
      newParentId: null,
    });
  });
});
