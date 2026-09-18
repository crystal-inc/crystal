import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import type { GenerateDevDesignResult } from '@repo/api-contracts';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { generateAndApplyDevDesign } from '@/features/frontier-dev/generateAndApplyDevDesign';

const appearance = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

function response(): GenerateDevDesignResult {
  return {
    schemaVersion: 1,
    candidateId: 'dev-smoke',
    rootIds: ['dev:smoke:root'],
    operations: [
      {
        kind: 'insertNode',
        node: {
          id: 'dev:smoke:root',
          type: 'frame',
          name: 'Generated design',
          parentId: null,
          components: {
            transform: { x: 10, y: 0, width: 240, height: 160, rotation: 0 },
            appearance: { ...appearance },
            children: {
              clipContent: false,
              flexLayout: {
                mode: 'flex',
                direction: 'horizontal',
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
                alignment: { horizontal: 'start', vertical: 'start' },
                distribution: { mode: 'packed', gap: 8 },
                wrap: false,
                counterAxis: { mode: 'auto' },
                stacking: 'last-on-top',
                padding: { top: 16, right: 16, bottom: 16, left: 16 },
                strokesIncludedInLayout: true,
              },
            },
          },
        },
      },
      {
        kind: 'insertNode',
        node: {
          id: 'dev:smoke:child',
          type: 'rect',
          name: 'Generated child',
          parentId: 'dev:smoke:root',
          components: {
            transform: { x: 16, y: 16, width: 80, height: 40, rotation: 0 },
            appearance: { ...appearance },
          },
        },
      },
      {
        kind: 'updateComponent',
        nodeId: 'dev:smoke:root',
        patch: {
          component: 'transform',
          value: { x: 50, y: 0, width: 240, height: 160, rotation: 0 },
        },
      },
    ],
    // The NATIVE SCENE SNAPSHOT version is 4; the resource bundle's is 1. Passing 1 here made
    // `createCandidateImmutableResourceContext` reject the snapshot, which is the same defect the
    // server's own EMPTY_SNAPSHOT carried until it was fixed.
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'frontier-dev-inter-400-normal',
          family: 'Inter',
          weight: 400,
          style: 'normal',
          bytes: [70, 48, 4, 0],
        },
      ],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    }),
  };
}

afterEach(() => {
  useActivePageStore.getState().setActivePageId(null);
});

describe('generateAndApplyDevDesign', () => {
  it('places one generated batch beside existing content and undoes it atomically', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `frontier-dev-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createNode('frame', {
        transform: { x: 20, y: 0, width: 200, height: 100, rotation: 0 },
      }),
      id: 'existing-root',
    });
    doc.undo.clear();
    useActivePageStore.getState().setActivePageId(page.id);
    const generate = vi.fn(async () => response());
    const select = vi.fn();
    const focus = vi.fn();

    try {
      await expect(
        generateAndApplyDevDesign(doc, 'Design a notes app landing page', {
          generate,
          select,
          focus,
        }),
      ).resolves.toEqual(['dev:smoke:root']);

      expect(generate).toHaveBeenCalledWith({
        prompt: 'Design a notes app landing page',
      });
      expect(
        page.sceneGraph.getNode('dev:smoke:root')?.components.transform.x,
      ).toBe(300);
      expect(page.sceneGraph.getNode('dev:smoke:child')).toBeDefined();
      expect(doc.getFont('frontier-dev-inter-400-normal')).toEqual({
        id: 'frontier-dev-inter-400-normal',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([70, 48, 4, 0]),
      });
      expect(doc.undo.undoStackLength).toBe(1);
      expect(doc.undo.peekUndoLabel()).toBe('Apply candidate');
      expect(select).toHaveBeenCalledWith(['dev:smoke:root']);
      expect(focus).toHaveBeenCalledWith(['dev:smoke:root']);

      await doc.undo.undoAsync();

      expect(page.sceneGraph.getNode('dev:smoke:root')).toBeUndefined();
      expect(page.sceneGraph.getNode('dev:smoke:child')).toBeUndefined();
      expect(page.sceneGraph.getNode('existing-root')).toBeDefined();
    } finally {
      await doc.destroy();
    }
  });
});
