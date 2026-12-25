import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createInstanceNode } from '@repo/engine/nodes';
import { componentLayerId, nodeSceneTarget } from '@repo/engine/scene';
import type { CanvasPlaySession } from '@repo/renderer';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  publishCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { usePrototypePlayStore } from '@/features/editor/core/stores/prototypePlay';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { LocalScene } from '@repo/engine/scene';
import {
  playPrototype,
  stopPrototype,
} from '@/features/editor/core/prototype/prototypePlayback';
import { PROTOTYPE_STAGE_ID } from '@/features/editor/core/prototype/prototypeStagePresenter';
import { registerLiveTestScene } from '../../../_sceneTargetTestUtils';

let doc: WorkspaceDoc;
let releaseScene: () => void;
let detachGraph: () => void;
let localScene: ReturnType<typeof registerLiveTestScene>['localScene'];
let session: CanvasPlaySession | null;
let pointerReleased: number;

function renderToolbar() {
  return render(<PrimaryToolbar />, {
    wrapper: ({ children }) => (
      <FullProductAccess>
        <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
      </FullProductAccess>
    ),
  });
}

beforeEach(async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: `prototype-player-${crypto.randomUUID()}`,
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x: 0, y: 0, width: 390, height: 844, rotation: 0 },
    }),
    id: 'home',
    name: 'Home',
  });
  graph.addNode({ ...createTestNode('frame'), id: 'other', name: 'Other' });
  detachGraph = attachSceneGraph(graph);
  setCurrentDoc(doc);
  const live = registerLiveTestScene(doc);
  localScene = live.localScene;
  releaseScene = live.release;
  session = null;
  pointerReleased = 0;
  publishCurrentCanvasEngine({
    id: 'test-canvas',
    play: {
      start: (s: CanvasPlaySession) => {
        session = s;
        return () => {
          session = null;
          pointerReleased++;
        };
      },
    },
  } as unknown as CanvasEngineResetPort);
  useSelectionStore.getState().clearSelection();
  useToolStore.setState({ activeTool: 'move', presenting: false });
});

afterEach(async () => {
  stopPrototype();
  cleanup();
  publishCurrentCanvasEngine(null);
  releaseScene();
  detachGraph();
  await doc.destroy();
});

describe('the prototype player', () => {
  it('plays the selected screen and swaps the tools for the player', async () => {
    const user = userEvent.setup();
    useSelectionStore.getState().select(nodeSceneTarget('home'));
    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Play prototype' }));

    const player = screen.getByRole('toolbar', { name: 'Prototype player' });
    expect(player.textContent).toContain('Home');
    expect(screen.queryByRole('toolbar', { name: 'Editor tools' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restart' })).toBeTruthy();
    // The canvas shows only the played screen, the pointer is the player's,
    // and nothing is selected or editable meanwhile.
    expect(localScene.getEffectiveChildIds(null)).toEqual([PROTOTYPE_STAGE_ID]);
    expect(session).not.toBeNull();
    expect(useToolStore.getState().presenting).toBe(true);
    expect(useSelectionStore.getState().selection.targets.size).toBe(0);
    useToolStore.getState().setTool('frame');
    expect(useToolStore.getState().activeTool).toBe('move');
  });

  it('Exit returns to editing with the canvas as it was', async () => {
    const user = userEvent.setup();
    useSelectionStore.getState().select(nodeSceneTarget('home'));
    renderToolbar();
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));

    await user.click(screen.getByRole('button', { name: 'Exit prototype' }));

    expect(screen.getByRole('toolbar', { name: 'Editor tools' })).toBeTruthy();
    expect(
      screen.queryByRole('toolbar', { name: 'Prototype player' }),
    ).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
    expect(pointerReleased).toBe(1);
    expect(useToolStore.getState().presenting).toBe(false);
  });

  it('Esc exits the player', async () => {
    const user = userEvent.setup();
    useSelectionStore.getState().select(nodeSceneTarget('home'));
    renderToolbar();
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));

    await user.keyboard('{Escape}');

    expect(
      screen.queryByRole('toolbar', { name: 'Prototype player' }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Play prototype' })).toBeTruthy();
    expect(localScene.isEmpty()).toBe(true);
  });

  it('does not start without a screen to play', async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Play prototype' }));

    expect(
      screen.queryByRole('toolbar', { name: 'Prototype player' }),
    ).toBeNull();
    expect(useToolStore.getState().presenting).toBe(false);
    expect(localScene.isEmpty()).toBe(true);
  });

  it('Exit gives the editor back the selection it had before playing', async () => {
    const user = userEvent.setup();
    useSelectionStore.getState().select(nodeSceneTarget('home'));
    renderToolbar();
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));
    expect(useSelectionStore.getState().selection.targets.size).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Exit prototype' }));

    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['home']);
  });

  it('Exit does not select a layer that went away while playing', () => {
    useSelectionStore.getState().setSelection([nodeSceneTarget('other')]);
    expect(playPrototype('home')).toBe(true);
    act(() => doc.getPages()[0]!.sceneGraph.removeNode('other'));
    act(() => stopPrototype());
    expect(useSelectionStore.getState().selection.targets.size).toBe(0);
  });

  it('a page change ends the play without animating to the old camera', () => {
    const animateTo = vi.fn();
    const original = useViewportStore.getState().animateTo;
    useViewportStore.setState({ animateTo });
    try {
      useActivePageStore.getState().setActivePageId(doc.getPages()[0]!.id);
      useSelectionStore.getState().select(nodeSceneTarget('home'));
      expect(playPrototype()).toBe(true);
      act(() => useActivePageStore.getState().setActivePageId('another-page'));
      expect(useToolStore.getState().presenting).toBe(false);
      expect(session).toBeNull();
      expect(animateTo).not.toHaveBeenCalled();
    } finally {
      useViewportStore.setState({ animateTo: original });
    }
  });

  it("ends when the page's graph or the canvas LocalScene is swapped underneath", () => {
    useSelectionStore.getState().select(nodeSceneTarget('home'));
    expect(playPrototype()).toBe(true);
    act(() =>
      setCurrentLocalScene(new LocalScene(doc.getPages()[0]!.sceneGraph)),
    );
    expect(session).toBeNull();
    expect(useToolStore.getState().presenting).toBe(false);
    expect(localScene.isEmpty()).toBe(true);

    setCurrentLocalScene(localScene);
    useSelectionStore.getState().select(nodeSceneTarget('home'));
    expect(playPrototype()).toBe(true);
    const second = doc.addPage('Second');
    act(() => {
      attachSceneGraph(doc.getPage(second)!.sceneGraph);
    });
    expect(session).toBeNull();
    expect(useToolStore.getState().presenting).toBe(false);
  });

  it('a start that throws never leaves the canvas presented', () => {
    publishCurrentCanvasEngine({
      id: 'broken-canvas',
      play: {
        start: () => {
          throw new Error('no pointer');
        },
      },
    } as unknown as CanvasEngineResetPort);
    useSelectionStore.getState().select(nodeSceneTarget('home'));
    expect(() => playPrototype()).toThrow('no pointer');
    expect(useToolStore.getState().presenting).toBe(false);
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['home']);
  });

  it('a switch to a flow that cannot start ends the play', () => {
    let starts = 0;
    publishCurrentCanvasEngine({
      id: 'failing-canvas',
      play: {
        start: () => {
          if (starts++ > 0) throw new Error('no pointer');
          return () => {};
        },
      },
    } as unknown as CanvasEngineResetPort);
    expect(playPrototype('home')).toBe(true);
    expect(() => act(() => void playPrototype('other'))).toThrow('no pointer');
    expect(useToolStore.getState().presenting).toBe(false);
    expect(usePrototypePlayStore.getState().playing).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });
});

/**
 * A screen's stored box can lag its layout: the canvas keeps the layout of
 * received and agent-made content off the document, and an instance takes its
 * size from its component.
 */
describe('the stage is as large as the screen is laid out', () => {
  const stage = () =>
    localScene.getEffectiveNode(PROTOTYPE_STAGE_ID)!.components.transform;
  const layOut = (id: string, height: number) =>
    localScene
      .forOwner('test-geometry', { role: 'derived-background' })
      .replaceOverride(id, { transform: { height } });

  it('a frame that hugs its content', () => {
    layOut('home', 1600);
    playPrototype('home');
    expect(stage()).toMatchObject({ width: 390, height: 1600 });
  });

  it('follows layout that settles while it plays, and then rests', async () => {
    playPrototype('home');
    expect(stage().height).toBe(844);
    layOut('home', 1600);
    await vi.waitFor(() => expect(stage().height).toBe(1600));
    const drawn = vi.fn();
    const stop = localScene.subscribe(drawn);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(drawn).not.toHaveBeenCalled();
    stop();
  });

  it('an instance of a component that hugs, reached from another screen', () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    const add = (id: string, components: object, parent?: string) =>
      graph.addNode({ ...createTestNode('frame', components), id }, parent);
    const box = (height: number) => ({
      x: 0,
      y: 0,
      width: 390,
      height,
      rotation: 0,
    });
    add('set', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    add(
      'variant',
      {
        transform: box(844),
        componentVariant: { coordinates: {} },
        children: {
          clipContent: true,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
      },
      'set',
    );
    add(
      'content',
      {
        transform: box(1600),
        componentLayer: { id: componentLayerId('content') },
      },
      'variant',
    );
    graph.addNode({
      ...createInstanceNode({
        transform: { ...box(844), x: 1000 },
        componentSetId: 'set',
        variantId: 'variant',
      }),
      id: 'detail',
    });
    graph.updateComponent('home', 'prototype', {
      interactions: [
        {
          id: 'go',
          trigger: { kind: 'click' },
          action: {
            kind: 'navigate',
            frameId: 'detail',
            transition: { kind: 'instant', durationMs: 0, easing: 'linear' },
          },
        },
      ],
    });
    playPrototype('home');
    session!.onClick('home');
    expect(localScene.getEffectiveChildIds(PROTOTYPE_STAGE_ID)).toEqual([
      'detail',
    ]);
    expect(stage()).toMatchObject({ width: 390, height: 1600 });
  });
});
