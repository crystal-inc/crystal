import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { down, makeCanvas, makeHarness, move, up } from './_selectionHarness';

describe('ordinary root frame entry', () => {
  it.each(
    [0, 1, 3].flatMap((sections) =>
      [
        'none',
        'root',
        ...(sections > 0 ? ['outer-section'] : []),
        ...(sections > 1 ? ['inner-section'] : []),
      ].map((selected) => ({ sections, selected })),
    ),
  )(
    'hovers and selects B through $sections Sections with selection $selected, then requires a completed second click for C',
    async ({ sections, selected }) => {
      const graph = createStandaloneSceneGraph();
      let parentId: string | null = null;
      const sectionIds: string[] = [];
      for (let i = 0; i < sections; i++) {
        const section = createNode('section', {
          transform: { x: 0, y: 0, width: 800, height: 600, rotation: 0 },
        });
        graph.addNode(section, parentId);
        parentId = section.id;
        sectionIds.push(section.id);
      }
      const a = createNode('frame', {
        transform: { x: 50, y: 50, width: 400, height: 400, rotation: 0 },
      });
      const b = createNode('frame', {
        transform: { x: 60, y: 60, width: 200, height: 200, rotation: 0 },
      });
      const sectionSelected = selected.endsWith('section');
      const c = createNode(sectionSelected ? 'rect' : 'frame', {
        transform: { x: 40, y: 40, width: 60, height: 60, rotation: 0 },
      });
      graph.addNode(a, parentId);
      graph.addNode(b, a.id);
      graph.addNode(c, b.id);
      const h = makeHarness(graph);
      if (selected === 'root') h.selection.selectedIds.add(a.id);
      if (selected === 'outer-section' && sectionIds[0])
        h.selection.selectedIds.add(sectionIds[0]);
      if (selected === 'inner-section' && parentId)
        h.selection.selectedIds.add(parentId);
      const handler = new SelectionHandler();
      handler.init(h.ctx);
      const canvas = makeCanvas();
      try {
        if (sectionSelected) {
          handler.onPointerMove(move(80, 80), canvas);
          expect(h.selection.hoveredId).toBeNull();
        }
        handler.onPointerMove(move(180, 180), canvas);
        expect(h.selection.hoveredId).toBe(b.id);
        handler.onPointerDown(down(180, 180), canvas);
        await handler.onPointerUp(up(180, 180), canvas);
        expect(h.selection.selectedIds).toEqual(new Set([b.id]));
        handler.onPointerMove(move(180, 180), canvas);
        expect(h.selection.hoveredId).toBe(b.id);
        handler.onPointerDown(down(180, 180), canvas);
        expect(h.selection.selectedIds).toEqual(new Set([b.id]));
        await handler.onPointerUp(up(180, 180), canvas);
        expect(h.selection.selectedIds).toEqual(new Set([c.id]));
      } finally {
        handler.destroy();
      }
    },
  );
});

it('does not make a coincident Section an entry barrier for its frame', async () => {
  const graph = createStandaloneSceneGraph();
  const box = { x: 0, y: 0, width: 200, height: 200, rotation: 0 };
  const section = createNode('section', { transform: box });
  const frame = createNode('frame', { transform: box });
  graph.addNode(section);
  graph.addNode(frame, section.id);
  const h = makeHarness(graph);
  const handler = new SelectionHandler();
  handler.init(h.ctx);
  const canvas = makeCanvas();
  try {
    handler.onPointerMove(move(100, 100), canvas);
    expect(h.selection.hoveredId).toBe(frame.id);
    handler.onPointerDown(down(100, 100), canvas);
    await handler.onPointerUp(up(100, 100), canvas);
    expect(h.selection.selectedIds).toEqual(new Set([frame.id]));
  } finally {
    handler.destroy();
  }
});
