import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import {
  DEFAULT_PROTOTYPE_TRANSITION,
  type PrototypeComponent,
} from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { CanvasPlaySession } from '@repo/renderer';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { HiddenWhilePlaying } from '@/features/editor/templates/primary/HiddenWhilePlaying';
import { PrototypeHotspotLayer } from '@/features/editor/ui/prototype/PrototypeHotspotLayer';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createMainCanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import {
  publishCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { usePrototypePlayStore } from '@/features/editor/core/stores/prototypePlay';
import { stopPrototype } from '@/features/editor/core/prototype/prototypePlayback';
import { PROTOTYPE_STAGE_ID } from '@/features/editor/core/prototype/prototypeStagePresenter';
import { registerLiveTestScene } from '../../../_sceneTargetTestUtils';

const BOX = { rotation: 0 } as const;

function navigateTo(frameId: string): PrototypeComponent {
  return {
    interactions: [
      {
        id: `to-${frameId}`,
        trigger: { kind: 'click' },
        action: {
          kind: 'navigate',
          frameId,
          transition: DEFAULT_PROTOTYPE_TRANSITION,
        },
      },
    ],
  };
}

let doc: WorkspaceDoc;
let releaseScene: () => void;
let detachGraph: () => void;
let localScene: ReturnType<typeof registerLiveTestScene>['localScene'];
let session: CanvasPlaySession | null;
let closeCanvas: AbortController;

/**
 * Two flows on one page: Onboarding (Welcome → Detail through a button) and
 * Checkout (Cart). The editor's toolbar, the hotspot layer over the main
 * canvas and a stand-in for the side panels are rendered together, as the
 * editor composes them.
 */
function renderEditor() {
  const canvas = createMainCanvasSession(doc, closeCanvas.signal);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FullProductAccess>
      <WorkspaceDocProvider value={doc}>
        <CanvasSessionProvider value={canvas}>{children}</CanvasSessionProvider>
      </WorkspaceDocProvider>
    </FullProductAccess>
  );
  return render(
    <>
      <label>
        Layer name
        <input />
      </label>
      <HiddenWhilePlaying>
        <aside aria-label='Layers'>Layers</aside>
      </HiddenWhilePlaying>
      <PrototypeHotspotLayer />
      <PrimaryToolbar />
    </>,
    { wrapper },
  );
}

beforeEach(async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: `prototype-play-${crypto.randomUUID()}`,
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 0, y: 0, width: 390, height: 844 },
      prototype: { interactions: [], flowStart: { name: 'Onboarding' } },
    }),
    id: 'welcome',
    name: 'Welcome',
  });
  graph.addNode(
    {
      ...createTestNode('rect', {
        transform: { ...BOX, x: 20, y: 40, width: 200, height: 48 },
        prototype: navigateTo('detail'),
      }),
      id: 'next',
      name: 'Next',
    },
    'welcome',
  );
  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 600, y: 0, width: 390, height: 844 },
    }),
    id: 'detail',
    name: 'Detail',
  });
  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 1200, y: 0, width: 390, height: 844 },
      prototype: { interactions: [], flowStart: { name: 'Checkout' } },
    }),
    id: 'cart',
    name: 'Cart',
  });
  detachGraph = attachSceneGraph(graph);
  setCurrentDoc(doc);
  const live = registerLiveTestScene(doc);
  localScene = live.localScene;
  releaseScene = live.release;
  session = null;
  closeCanvas = new AbortController();
  publishCurrentCanvasEngine({
    id: 'test-canvas',
    play: {
      start: (s: CanvasPlaySession) => {
        session = s;
        return () => {
          session = null;
        };
      },
    },
  } as unknown as CanvasEngineResetPort);
  mainCanvasViewState.viewportSize.getState().setOrigin(0, 0);
  mainCanvasViewState.viewportSize.getState().setSize(1200, 800);
  useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1 });
  useSelectionStore.getState().clearSelection();
  useToolStore.setState({ activeTool: 'move', presenting: false });
  usePrototypePlayStore.setState({ hotspotsShown: false, hotspotFlash: 0 });
});

afterEach(async () => {
  stopPrototype();
  cleanup();
  closeCanvas.abort();
  publishCurrentCanvasEngine(null);
  releaseScene();
  detachGraph();
  await doc.destroy();
});

const player = () => screen.getByRole('toolbar', { name: 'Prototype player' });
const playerRole = () =>
  screen.queryByRole('toolbar', { name: 'Prototype player' });

describe('the Play button', () => {
  it('is a labelled action apart from the Live switch', () => {
    renderEditor();
    const play = screen.getByRole('button', { name: 'Play prototype' });
    expect(play.textContent).toBe('Play');
    const live = screen.getByRole('switch', { name: 'Live mode' });
    // Not one control of the tools bar: each sits in its own bar.
    expect(live.parentElement?.contains(play)).toBe(false);
  });

  it('plays the flow the selection sits on', async () => {
    const user = userEvent.setup();
    useSelectionStore.getState().select(nodeSceneTarget('cart'));
    renderEditor();
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));
    expect(
      within(player()).getByRole('combobox', { name: 'Flow' }).textContent,
    ).toContain('Checkout');
  });
});

describe('the ⌘↵ / Ctrl+Enter shortcut', () => {
  it('plays the page’s first flow', async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(player().textContent).toContain('Welcome');
    expect(localScene.getEffectiveChildIds(null)).toEqual([PROTOTYPE_STAGE_ID]);
  });

  it('does nothing while a field is being typed in, nor on a plain Enter', async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByLabelText('Layer name'));
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(playerRole()).toBeNull();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Enter}');
    expect(playerRole()).toBeNull();
    expect(useToolStore.getState().presenting).toBe(false);
  });
});

describe('the player HUD', () => {
  async function playing() {
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));
    return user;
  }

  it('shows the screen and how deep it is, and Back returns', async () => {
    const user = await playing();
    expect(within(player()).getByText('Welcome')).toBeTruthy();
    expect(within(player()).getByLabelText('Screen 1')).toBeTruthy();
    const back = within(player()).getByRole('button', { name: 'Back' });
    expect((back as HTMLButtonElement).disabled).toBe(true);

    act(() => session!.onClick('next'));
    expect(within(player()).getByText('Detail')).toBeTruthy();
    expect(within(player()).getByLabelText('Screen 2')).toBeTruthy();

    await user.click(within(player()).getByRole('button', { name: 'Back' }));
    expect(within(player()).getByText('Welcome')).toBeTruthy();
    expect(within(player()).getByLabelText('Screen 1')).toBeTruthy();
  });

  it('← and R go back and restart from the keyboard', async () => {
    const user = await playing();
    act(() => session!.onClick('next'));
    await user.keyboard('{ArrowLeft}');
    expect(within(player()).getByText('Welcome')).toBeTruthy();
    act(() => session!.onClick('next'));
    await user.keyboard('r');
    expect(within(player()).getByText('Welcome')).toBeTruthy();
    expect(within(player()).getByLabelText('Screen 1')).toBeTruthy();
  });

  it('switches to another flow of the page and keeps the play', async () => {
    const user = await playing();
    await user.click(within(player()).getByRole('combobox', { name: 'Flow' }));
    await user.click(screen.getByRole('option', { name: 'Checkout' }));
    expect(within(player()).getByText('Cart')).toBeTruthy();
    expect(useToolStore.getState().presenting).toBe(true);
    expect(localScene.getEffectiveChildIds(null)).toEqual([PROTOTYPE_STAGE_ID]);
    expect(session).not.toBeNull();
  });

  it('Show in editor leaves the player with the screen on show selected', async () => {
    const user = await playing();
    act(() => session!.onClick('next'));
    await user.click(
      within(player()).getByRole('button', { name: 'Show in editor' }),
    );
    expect(playerRole()).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['detail']);
  });
});

describe('hotspots', () => {
  async function playing() {
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));
    return user;
  }

  it('H outlines every clickable area of the screen until pressed again', async () => {
    const user = await playing();
    expect(screen.queryByRole('img', { name: 'Hotspots' })).toBeNull();
    await user.keyboard('h');
    const outline = screen.getByRole('img', { name: 'Hotspots' });
    expect(outline.querySelectorAll('polygon')).toHaveLength(1);
    expect(
      within(player())
        .getByRole('button', { name: 'Show hotspots' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    await user.keyboard('h');
    expect(screen.queryByRole('img', { name: 'Hotspots' })).toBeNull();
  });

  it('a click that does nothing flashes them; one that acts does not', async () => {
    await playing();
    act(() => session!.onClick('welcome'));
    const flash = screen.getByRole('img', { name: 'Hotspots flash' });
    expect(
      flash.querySelector('.prototype-hotspot-flash polygon'),
    ).not.toBeNull();
    const before = usePrototypePlayStore.getState().hotspotFlash;
    act(() => session!.onClick('next'));
    expect(usePrototypePlayStore.getState().hotspotFlash).toBe(before);
  });

  it('a new play starts without a flash left over from the last one', async () => {
    const user = await playing();
    act(() => session!.onClick(null));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));
    expect(screen.queryByRole('img', { name: 'Hotspots flash' })).toBeNull();
  });
});

describe('the editing chrome while playing', () => {
  it('hides the side panels and gives them back on exit', async () => {
    const user = userEvent.setup();
    renderEditor();
    expect(screen.getByRole('complementary', { name: 'Layers' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));
    expect(screen.queryByRole('complementary', { name: 'Layers' })).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('complementary', { name: 'Layers' })).toBeTruthy();
  });

  it('Esc puts the camera and the selection back as they were before Play', async () => {
    const animateTo = vi.fn();
    const original = useViewportStore.getState().animateTo;
    useViewportStore.setState({ animateTo });
    try {
      const user = userEvent.setup();
      useViewportStore.getState().setViewport({ x: 37, y: -12, scale: 0.5 });
      useSelectionStore.getState().select(nodeSceneTarget('next'));
      renderEditor();
      await user.click(screen.getByRole('button', { name: 'Play prototype' }));
      await user.click(
        within(player()).getByRole('combobox', { name: 'Flow' }),
      );
      await user.click(screen.getByRole('option', { name: 'Checkout' }));
      await user.keyboard('{Escape}');
      // Each flow framed its own start; the exit goes back to before Play,
      // not to the first flow's framing.
      expect(animateTo).toHaveBeenLastCalledWith({ x: 37, y: -12, scale: 0.5 });
      expect([
        ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
      ]).toEqual(['next']);
    } finally {
      useViewportStore.setState({ animateTo: original });
    }
  });
});
