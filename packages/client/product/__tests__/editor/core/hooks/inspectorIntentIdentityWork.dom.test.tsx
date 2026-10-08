import { act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  renderEditorFixture,
  createEditorPresenceSession,
} from './_editorFixture';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
const generation = vi.hoisted(() => ({ calls: 0, styleQueries: 0 }));
vi.mock('@repo/engine/scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/engine/scene')>();
  return {
    ...actual,
    resolveStyleTargetIds: (
      ...args: Parameters<typeof actual.resolveStyleTargetIds>
    ) => {
      generation.styleQueries++;
      return actual.resolveStyleTargetIds(...args);
    },
  };
});
vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/shared')>();
  return {
    ...actual,
    generateId: () => {
      generation.calls++;
      return actual.generateId();
    },
  };
});
it('does not rebuild style membership or assign handles when 400 selected shapes only move', async () => {
  const nodes = Array.from({ length: 400 }, (_, index) =>
    createNode('rect', {
      transform: { x: index * 20, y: 0, width: 15, height: 10, rotation: 0 },
    }),
  );
  const mounted = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    nodes,
  });
  const session = createEditorPresenceSession();
  try {
    act(() => session.begin());
    generation.calls = 0;
    generation.styleQueries = 0;
    for (let move = 1; move <= 5; move++) {
      act(() =>
        session.preview(
          nodes.map((node) => ({
            kind: 'set-property',
            target: nodeSceneTarget(node.id),
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['x'],
            },
            value: node.components.transform.x + move,
          })),
        ),
      );
      expect(generation.calls).toBe(0);
      expect(generation.styleQueries).toBe(0);
    }
    act(() => session.cancel());
    generation.styleQueries = 0;
    act(() =>
      mounted.doc
        .getPages()[0]!
        .sceneGraph.updateComponent(nodes[0]!.id, 'appearance', {
          opacity: 0.5,
        }),
    );
    expect(generation.styleQueries).toBeGreaterThan(0);
    expect(mounted.container.textContent).toContain('Fill');
    expect(
      mounted.doc.getPages()[0]!.sceneGraph.getNode(nodes[0]!.id)?.components
        .transform.x,
    ).toBe(0);
  } finally {
    act(() => session.cancel());
    await mounted.close();
  }
});
