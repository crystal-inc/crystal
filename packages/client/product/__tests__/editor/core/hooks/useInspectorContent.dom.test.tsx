import type { InspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { EditIntent } from '@repo/engine/operations';
import { SceneLiveEditSession } from '@repo/renderer';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useInspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import {
  clearLocalPresence,
  presenceProvider,
} from '@/features/editor/core/engine/presenceProvider';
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
    // These cases mutate `activeSubTools`, so restore the store's seed —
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
        presence: presenceProvider,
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

  it('shows frame presets while the frame tool is active even with a selection', () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));
    setFrameSubTool('frame');

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('frame-presets');
  });

  it('shows the selection inspector for the slice sub-tool with a selection', () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));
    setFrameSubTool('slice');

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('selection');
  });

  it('falls back to the document view for the slice sub-tool with nothing selected', () => {
    setFrameSubTool('slice');

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('default');
  });

  it('keeps the path editor ahead of the frame tool', () => {
    useSelectionStore.setState({ editingPathId: 'path-1' });
    setFrameSubTool('frame');

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('path');
  });

  it('shows the selection inspector for a selection under the move tool', () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('selection');
  });

  it('falls back to the document view with nothing selected', () => {
    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('default');
  });
});
