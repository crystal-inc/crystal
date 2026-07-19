/** @jest-environment jsdom */
import React from 'react';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTextDocFragment, createNode, textFragmentToPmJson } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph, requireGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useTextMarkNumberEditBinding } from '@/features/editor/core/workspace/useTextMarkNumberEditBinding';
import { PropertyInput } from '@/features/editor/ui/properties/inputs';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => {
  cleanup();
  setCurrentLocalScene(null);
  useActivePageStore.getState().setActivePageId(null);
});

function fontSize(fragment: ReturnType<typeof buildTextDocFragment>): number | undefined {
  const doc = textFragmentToPmJson(fragment);
  const paragraph = doc.content?.[0];
  const run = paragraph?.content?.[0];
  const mark = run?.marks?.find((candidate) => candidate.type === 'fontSize');
  return mark?.attrs?.value as number | undefined;
}

describe('useTextMarkNumberEditBinding', () => {
  it('routes a typography scrub through LocalScene and commits one latest semantic edit', async () => {
    const requestPointerLock = HTMLElement.prototype.requestPointerLock;
    const exitPointerLock = document.exitPointerLock;
    HTMLElement.prototype.requestPointerLock = vi.fn();
    document.exitPointerLock = vi.fn();
    let localScene: LocalScene;
    let nodeId = '';
    try {
      const result = await renderWithDoc(<Harness />, {
        setup(doc) {
          const page = doc.getPages()[0]!;
          const node = createNode('text', {
            transform: { x: 0, y: 0, width: 200, height: 40 },
          });
          node.components.text!.doc = buildTextDocFragment([
            {
              runs: [
                {
                  text: 'Hello',
                  marks: [
                    {
                      type: 'fontSize',
                      attrs: { value: 16, variableRef: null },
                    },
                  ],
                },
              ],
            },
          ]);
          nodeId = node.id;
          page.sceneGraph.addNode(node);
          attachSceneGraph(page.sceneGraph);
          useActivePageStore.getState().setActivePageId(page.id);
          localScene = new LocalScene(page.sceneGraph);
          setCurrentLocalScene(localScene);
          doc.undo.stopCapturing();
        },
      });
      const doc = result.doc;
      const page = doc.getPages()[0]!;
      const beforeUndo = doc.undo.undoStackLength;

      fireEvent.pointerDown(screen.getByText('Size'));
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 3 }));
      });
      expect(fontSize(localScene!.getEffectiveNode(nodeId)!.components.text!.doc)).toBe(19);
      expect(fontSize(page.sceneGraph.getNode(nodeId)!.components.text!.doc)).toBe(16);

      act(() => {
        window.dispatchEvent(new MouseEvent('mouseup'));
      });
      await waitFor(() => {
        expect(fontSize(page.sceneGraph.getNode(nodeId)!.components.text!.doc)).toBe(19);
      });
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
      expect(localScene!.isEmpty()).toBe(true);
    } finally {
      HTMLElement.prototype.requestPointerLock = requestPointerLock;
      document.exitPointerLock = exitPointerLock;
    }
  });
});

function Harness() {
  const nodeId = requireGraph().getRootIds()[0]!;
  const editBinding = useTextMarkNumberEditBinding({
    nodeIds: [nodeId],
    scope: { kind: 'whole' },
    markName: 'fontSize',
    target: { kind: 'text', field: 'fontSize' },
    label: 'Edit font size',
  });
  return <PropertyInput label="Size" value={16} onChange={() => {}} editBinding={editBinding} />;
}
