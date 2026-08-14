/** @jest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTextDocFragment,
  createNode,
  textFragmentToPmJson,
  textSchema,
} from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  attachSceneGraph,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useTextMarkNumberEditBinding } from '@/features/editor/core/workspace/useTextMarkNumberEditBinding';
import { PropertyInput } from '@/features/editor/ui/properties/inputs';
import {
  clearActiveTextEditingContext,
  setActiveTextEditingContext,
} from '@/features/text-editor/activeContext';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => {
  cleanup();
  clearActiveTextEditingContext();
  setCurrentLocalScene(null);
  useActivePageStore.getState().setActivePageId(null);
});

function fontSize(
  fragment: ReturnType<typeof buildTextDocFragment>,
): number | undefined {
  const doc = textFragmentToPmJson(fragment);
  const paragraph = doc.content?.[0];
  const run = paragraph?.content?.[0];
  const mark = run?.marks?.find(
    (candidate: { type: string; attrs?: Record<string, unknown> }) =>
      candidate.type === 'fontSize',
  );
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
    let originalFragment: ReturnType<typeof buildTextDocFragment>;
    try {
      const result = await renderWithDoc(<Harness />, {
        setup(doc) {
          const page = doc.getPages()[0]!;
          const node = createNode('text', {
            transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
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
          originalFragment = page.sceneGraph.getNode(node.id)!.components.text!
            .doc;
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
      expect(
        fontSize(localScene!.getEffectiveNode(nodeId)!.components.text!.doc),
      ).toBe(19);
      expect(
        fontSize(page.sceneGraph.getNode(nodeId)!.components.text!.doc),
      ).toBe(16);

      act(() => {
        window.dispatchEvent(new MouseEvent('mouseup'));
      });
      await waitFor(() => {
        expect(
          fontSize(page.sceneGraph.getNode(nodeId)!.components.text!.doc),
        ).toBe(19);
      });
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
      expect(localScene!.isEmpty()).toBe(true);
      expect(page.sceneGraph.getNode(nodeId)!.components.text!.doc).toBe(
        originalFragment!,
      );
    } finally {
      HTMLElement.prototype.requestPointerLock = requestPointerLock;
      document.exitPointerLock = exitPointerLock;
    }
  });

  it('returns focus to the active text editor after a direct range value commit', async () => {
    const focus = vi.fn();
    await renderWithDoc(<RangeHarness />, {
      setup(doc) {
        const page = doc.getPages()[0]!;
        const node = createNode('text', {
          transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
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
        page.sceneGraph.addNode(node);
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.getState().setActivePageId(page.id);
        setCurrentLocalScene(new LocalScene(page.sceneGraph));

        const editorState = EditorState.create({
          schema: textSchema,
          doc: textSchema.nodes.doc!.create(null, [
            textSchema.nodes.paragraph!.create(null, textSchema.text('Hello')),
          ]),
        });
        const view = { state: editorState, focus } as unknown as EditorView;
        setActiveTextEditingContext({
          nodeId: node.id,
          view,
          fragment: node.components.text!.doc,
        });
      },
    });

    const input = screen.getByLabelText('Size');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '30' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(focus).toHaveBeenCalledOnce();
    });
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
  return (
    <PropertyInput
      label='Size'
      value={16}
      onChange={() => {}}
      editBinding={editBinding}
    />
  );
}

function RangeHarness() {
  const nodeId = requireGraph().getRootIds()[0]!;
  const editBinding = useTextMarkNumberEditBinding({
    nodeIds: [nodeId],
    scope: { kind: 'range', nodeId, from: 1, to: 6 },
    markName: 'fontSize',
    target: { kind: 'text', field: 'fontSize' },
    label: 'Edit font size',
  });
  return (
    <PropertyInput
      label='Size'
      value={16}
      onChange={() => {}}
      nodeId={nodeId}
      target={{ kind: 'text', field: 'fontSize' }}
      editBinding={editBinding}
    />
  );
}
