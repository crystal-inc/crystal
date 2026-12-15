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
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { isApplePlatform } from '@/shared/utils/keyboard';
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
  it('refuses every locked command on its real selection without changing persistence or history', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup(workspace) {
        const graph = workspace.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createNode('group', { appearance: { locked: true } }),
          id: 'group',
        });
        graph.addNode({
          ...createNode('frame', { appearance: { locked: true } }),
          id: 'frame',
        });
        graph.addNode({
          ...createNode('frame', {
            appearance: { locked: true },
            children: { flexLayout: DEFAULT_FLEX_LAYOUT },
          }),
          id: 'layout',
        });
        for (const id of ['group', 'frame', 'layout'])
          graph.addNode({ ...createNode('rect'), id: `${id}-child` }, id);
        for (const [id, x] of [
          ['second', 100],
          ['third', 200],
        ] as const) {
          graph.addNode({
            ...createNode('rect', {
              transform: { x, y: 0, width: 20, height: 20 },
            }),
            id,
          });
        }
      },
    });
    documents.push(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    const before = encodeNativeSceneSnapshot(graph, graph.getChildIds(null));
    doc.undo.stopCapturing();
    const undoCount = doc.undo.undoStackLength;
    const meta = isApplePlatform ? 'Meta' : 'Control';
    const pressed: KeyboardEvent[] = [];
    const observeKey = (event: KeyboardEvent) => {
      if (event.key.length === 1) pressed.push(event);
    };
    document.addEventListener('keydown', observeKey, true);
    try {
      for (const [action, ids, key, trigger] of [
        ['group', ['group'], `{${meta}>}g{/${meta}}`, 'g'],
        ['frame wrapper', ['frame'], `{${meta}>}{Alt>}g{/Alt}{/${meta}}`, 'g'],
        ['duplicate', ['frame'], `{${meta}>}d{/${meta}}`, 'd'],
        ['ungroup', ['group'], `{${meta}>}{Shift>}g{/Shift}{/${meta}}`, 'g'],
        ['remove AL', ['layout'], '{Alt>}{Shift>}a{/Shift}{/Alt}', 'a'],
        ['hide', ['frame'], `{${meta}>}{Shift>}h{/Shift}{/${meta}}`, 'h'],
        ['flip horizontal', ['frame'], '{Shift>}h{/Shift}', 'h'],
        ['flip vertical', ['group', 'frame'], '{Shift>}v{/Shift}', 'v'],
        ['align', ['frame', 'second', 'third'], '{Alt>}a{/Alt}', 'a'],
        [
          'distribute',
          ['frame', 'second', 'third'],
          `{${meta}>}{Alt>}h{/Alt}{/${meta}}`,
          'h',
        ],
      ] as const) {
        act(() =>
          useSelectionStore.getState().setSelection(ids.map(nodeSceneTarget)),
        );
        expect(
          [...sceneSelectionNodeIds(useSelectionStore.getState().selection)],
          action,
        ).toEqual(ids);

        pressed.length = 0;
        await user.keyboard(key);
        expect(
          pressed.map((event) => event.key.toLowerCase()),
          action,
        ).toEqual([trigger]);
        expect(pressed[0]?.defaultPrevented, action).toBe(true);
        await awaitWorkspaceActionsIdle(doc);
        expect(
          encodeNativeSceneSnapshot(graph, graph.getChildIds(null)),
          action,
        ).toEqual(before);
        expect(doc.undo.undoStackLength, action).toBe(undoCount);
      }
    } finally {
      document.removeEventListener('keydown', observeKey, true);
    }
  });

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

  it('selects Frame, Slice and Section and can return from Slice to Frame', async () => {
    await renderShortcuts();
    const user = userEvent.setup();
    for (const [key, subTool] of [
      ['f', 'frame'],
      ['s', 'slice'],
      ['f', 'frame'],
      ['{Shift>}s{/Shift}', 'section'],
    ] as const) {
      await user.keyboard(key);
      expect(useToolStore.getState().activeTool, key).toBe('frame');
      expect(useToolStore.getState().activeSubTools.frame, key).toBe(subTool);
    }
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
