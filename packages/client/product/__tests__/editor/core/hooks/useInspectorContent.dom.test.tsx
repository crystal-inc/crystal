import {
  useInspectorContent,
  type InspectorContent,
} from '@/features/editor/core/hooks/useInspectorContent';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { EditIntent } from '@repo/engine/operations';
import { SceneLiveEditSession } from '@repo/renderer';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { clearLocalPresence } from '@/features/editor/core/engine/presenceProvider';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { renderWithDoc } from '../../../_test-utils';

let activeProjectionSession: SceneLiveEditSession | null = null;

function InspectorContentProbe({
  onRender,
}: {
  onRender: (content: InspectorContent) => void;
}) {
  const content = useInspectorContent();
  onRender(content);
  return null;
}

/** Activates the frame family with one sub-tool, the way `setSubTool` does. */
function setFrameSubTool(subTool: string): void {
  useToolStore.setState({
    activeTool: 'frame',
    activeSubTools: {
      ...useToolStore.getState().activeSubTools,
      frame: subTool,
    },
  });
}

afterEach(() => {
  activeProjectionSession?.cancel();
  activeProjectionSession = null;
  cleanup();
  clearLocalPresence();
  useActivePageStore.setState({ activePageId: null });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useToolStore.setState({
    activeTool: 'move',
    // These cases mutate `activeSubTools`, so restore the store's seed;
    // otherwise a 'slice' sub-tool leaks into every later case in the file.
    activeSubTools: {
      move: 'move',
      frame: 'frame',
      shapes: 'rect',
      pen: 'pen',
    },
  });
});

describe('useInspectorContent', () => {
  it('does not rerender for geometry-only updates while authored creation stays active', async () => {
    const renders: InspectorContent[] = [];
    const rendered = await renderWithDoc(
      <InspectorContentProbe onRender={(content) => renders.push(content)} />,
      {
        setup: (doc) => {
          const page = doc.getPages()[0]!;
          page.sceneGraph.addNode({
            ...createTestNode('rect'),
            id: 'node-1',
          });
          attachSceneGraph(page.sceneGraph);
          useActivePageStore.setState({ activePageId: page.id });
          useSelectionStore.getState().select(nodeSceneTarget('node-1'));
          setFrameSubTool('frame');
        },
      },
    );
    const session = new SceneLiveEditSession({
      state: createStateProvider(),
      preview: {
        kind: 'presence',
        presence: rendered.presence,
        gestureKind: 'creation',
        gestureId: 'inspector-content-selector',
        seedNodeIds: ['node-1'],
      },
    });
    activeProjectionSession = session;
    const transformIntent = (width: number): EditIntent => ({
      kind: 'set-property',
      target: nodeSceneTarget('node-1'),
      property: {
        kind: 'component-field',
        component: 'transform',
        path: ['width'],
      },
      value: width,
    });

    act(() => session.begin());
    expect(renders).toEqual(['frame-presets', 'selection']);

    act(() => session.preview([transformIntent(120)]));
    act(() => session.preview([transformIntent(140)]));

    expect(renders).toEqual(['frame-presets', 'selection']);
    rendered.unmount();
  });

  it('shows drawing controls before the first vertex, even with an existing selection', () => {
    const { result } = renderHook(() => useInspectorContent());
    act(() => useToolStore.getState().setSubTool('pen', 'pen'));
    expect(result.current).toBe('drawing');
    act(() => useSelectionStore.getState().select(nodeSceneTarget('node-1')));
    act(() => useToolStore.getState().setSubTool('pen', 'pencil'));
    expect(result.current).toBe('drawing');
    act(() => useToolStore.getState().setTool('move'));
    expect(result.current).toBe('selection');
  });

  it('uses the settled selection for Move and Slice and gives path editing priority', () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));
    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('selection');
    act(() => useSelectionStore.getState().clearSelection());
    expect(result.current).toBe('default');

    act(() => setFrameSubTool('slice'));
    expect(result.current).toBe('default');
    act(() => useSelectionStore.getState().select(nodeSceneTarget('node-1')));
    expect(result.current).toBe('selection');

    act(() => {
      useSelectionStore.getState().clearSelection();
      useSelectionStore.setState({ editingPathId: 'path-1' });
      setFrameSubTool('frame');
    });
    expect(result.current).toBe('path');
  });
});
