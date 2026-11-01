import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { encodeNativeSceneSnapshot } from '@repo/engine/serialization';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';
import { nodeSceneTarget } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, act } from '@testing-library/react';
import { renderWithDoc } from '../../_test-utils';
import type { WorkspaceDoc } from '@repo/workspace';
import userEvent from '@testing-library/user-event';
import { useInspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useToolStore } from '@/features/editor/core/stores/tools';

/**
 * Installs the global tool-shortcut listener and surfaces the inspector's
 * content decision as text, so a keystroke can be followed all the way through
 * to the panel the user ends up looking at.
 *
 * The sampled color shortcut now shares the real document-scoped token editor,
 * so tool switching is mounted under the same active document context.
 */
function ShortcutHost() {
  useToolShortcuts();
  useSelectionShortcuts();
  const content = useInspectorContent();
  return <output>{content}</output>;
}

const documents: WorkspaceDoc[] = [];
async function renderShortcuts() {
  const rendered = await renderWithDoc(<ShortcutHost />);
  documents.push(rendered.doc);
}

afterEach(async () => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: {
      move: 'move',
      frame: 'frame',
      shapes: 'rect',
      pen: 'pen',
    },
  });
  for (const doc of documents.splice(0)) await doc.destroy();
});

describe('keyboard shortcuts: tool switching', () => {
  it.each([
    ['group', 'group', 'g', false],
    ['frame wrapper', 'frame', 'g', true],
    ['duplicate', 'frame', 'd', false],
    ['ungroup', 'group', '{Shift>}g{/Shift}', false],
    ['remove AL', 'frame', '{Alt>}{Shift>}a{/Shift}{/Alt}', false],
    ['align', 'frame', '{Alt>}a{/Alt}', false],
    ['distribute', 'frame', '{Alt>}h{/Alt}', false],
  ] as const)(
    '%s cannot edit a selection containing a locked element',
    async (action, type, key, alt) => {
      const { doc, user } = await renderWithDoc(<ShortcutHost />, {
        setup: (workspace) => {
          const graph = workspace.getPages()[0]!.sceneGraph;
          attachSceneGraph(graph);
          graph.addNode({
            ...createNode(type, {
              appearance: { locked: true },
              ...(action === 'remove AL'
                ? { children: { flexLayout: DEFAULT_FLEX_LAYOUT } }
                : {}),
            }),
            id: 'locked',
          });
          graph.addNode({
            ...createNode('rect', {
              transform: { x: 100, y: 0, width: 20, height: 20 },
            }),
            id: 'second',
          });
          graph.addNode({
            ...createNode('rect', {
              transform: { x: 200, y: 0, width: 20, height: 20 },
            }),
            id: 'third',
          });
          graph.addNode({ ...createNode('rect'), id: 'child' }, 'locked');
          useSelectionStore
            .getState()
            .setSelection([
              nodeSceneTarget('locked'),
              ...(['align', 'distribute'].includes(action)
                ? [nodeSceneTarget('second'), nodeSceneTarget('third')]
                : []),
            ]);
        },
      });
      documents.push(doc);
      const graph = doc.getPages()[0]!.sceneGraph;
      const before = encodeNativeSceneSnapshot(graph, graph.getChildIds(null));
      doc.undo.stopCapturing();
      const undoCount = doc.undo.undoStackLength;
      const meta = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';
      const native = ['align', 'remove AL'].includes(action)
        ? key
        : `{${meta}>}${alt ? '{Alt>}' : ''}${key}${alt ? '{/Alt}' : ''}{/${meta}}`;
      await user.keyboard(native);
      await awaitWorkspaceActionsIdle(doc);
      expect(encodeNativeSceneSnapshot(graph, graph.getChildIds(null))).toEqual(
        before,
      );
      expect(doc.undo.undoStackLength).toBe(undoCount);
    },
  );

  it('keeps tool shortcuts inside a focused field and resumes them after blur', async () => {
    await renderShortcuts();
    const input = document.createElement('input');
    document.body.append(input);
    try {
      input.focus();
      act(() =>
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'f',
            code: 'KeyF',
            cancelable: true,
          }),
        ),
      );
      expect(useToolStore.getState().activeTool).toBe('move');
      input.blur();
      act(() =>
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'f',
            code: 'KeyF',
            cancelable: true,
          }),
        ),
      );
      expect(useToolStore.getState().activeTool).toBe('frame');
    } finally {
      input.remove();
    }
  });

  it('F selects the frame tool on its Frame sub-tool', async () => {
    await renderShortcuts();

    const user = userEvent.setup();
    await user.keyboard('f');

    expect(useToolStore.getState().activeTool).toBe('frame');
    expect(useToolStore.getState().activeSubTools['frame']).toBe('frame');
  });

  it('S selects the frame tool on its Slice sub-tool', async () => {
    await renderShortcuts();

    const user = userEvent.setup();
    await user.keyboard('s');

    expect(useToolStore.getState().activeTool).toBe('frame');
    expect(useToolStore.getState().activeSubTools['frame']).toBe('slice');
  });

  it('Shift+S selects the frame tool on its Section sub-tool', async () => {
    await renderShortcuts();

    const user = userEvent.setup();
    await user.keyboard('{Shift>}s{/Shift}');

    expect(useToolStore.getState().activeTool).toBe('frame');
    expect(useToolStore.getState().activeSubTools['frame']).toBe('section');
  });

  it('F returns to the Frame sub-tool after S selected Slice', async () => {
    await renderShortcuts();

    const user = userEvent.setup();
    await user.keyboard('s');
    await user.keyboard('f');

    expect(useToolStore.getState().activeTool).toBe('frame');
    expect(useToolStore.getState().activeSubTools['frame']).toBe('frame');
  });

  it('shows the frame presets after S then F, even with a node selected', async () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));
    await renderShortcuts();

    const user = userEvent.setup();
    await user.keyboard('s');
    // Slice belongs to the frame family, so the inspector must stay on the
    // selected node's properties rather than offering frame sizes.
    expect(screen.getByText('selection')).toBeTruthy();

    await user.keyboard('f');

    expect(screen.getByText('frame-presets')).toBeTruthy();
  });
});
