/**
 * The canvas column's three drag rules: that they are not there until there is
 * something to divide, that the column sizes itself until one is dragged, and
 * that a dragged height belongs to the document it was dragged over.
 *
 * Every case drives a real pointer press, move and release on the rule itself,
 * and asserts what the reader's gesture turned into: the height that lands on
 * the card, the value the rule reports, and what is left in storage.
 *
 * ## What jsdom can and cannot say here
 *
 * jsdom lays nothing out, so the height a module ACTUALLY renders at is not
 * observable in this file — no case here can tell you the Layers card came out
 * 412px tall, and none claims to.
 *
 * What IS observable is the seam the sizing runs through. The hook learns a
 * module's height from a `ResizeObserver` and `getBoundingClientRect`, and both
 * are supplied below, so a case can say what a browser would have reported and
 * then hold the consequence — which is how "the drag starts where the module
 * is" is covered rather than reasoned about. Where nothing is reported, the
 * hook's documented seed stands in, and the arithmetic is stated against it.
 */
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { useQueryClient } from '@tanstack/react-query';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createFakeAgentSessionService, SCRIPTED_MODEL } from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from './_workSpaceHarness';
import type userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { renderWithProductData } from '../../../_test-utils';
import { addTestSet, setTestToken } from '../../../_tokenTestUtils';

/** Tasks seeds at its ceiling, so a 40px drag down lands here. */
const TASKS_SEED_HEIGHT = 160;
/**
 * Tokens seeds at its own, taller ceiling — three groups of swatches; Layers
 * borrows the same number.
 */
const TOKENS_SEED_HEIGHT = 331;
const LAYERS_SEED_HEIGHT = TOKENS_SEED_HEIGHT;
const DRAG_DELTA = 40;

/**
 * The declared floors a drag has to leave for whatever sits below it, and the
 * clearance the column keeps at its own bottom for the toolbar.
 *
 * Restated here rather than imported on purpose: these are the numbers the
 * arithmetic below is checked AGAINST, and a test that imported them would
 * agree with the source however either of them changed.
 */
const COLUMN_BOTTOM_INSET = 80;
const MODULE_MIN_HEIGHT = 68;

function SidebarHarness({ fake }: { fake: ReturnType<typeof createFakeAgentSessionService> }) {
  const doc = useWorkspaceDoc();
  const queryClient = useQueryClient();
  return (
    <WorkSpaceHarness>
      <SidebarHomeView />
      <button type='button' onClick={() => {
        fake.setSessions([{
          sessionId: 'seed-session', documentId: doc.id,
          model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
          title: 'Saved task', lastTurn: null, createdAt: new Date(0).toISOString(),
        }]);
        void queryClient.invalidateQueries();
      }}>Seed saved task</button>
    </WorkSpaceHarness>
  );
}

/**
 * A Token Set with something in it.
 *
 * The Tokens module has a rule only where it has a palette to scale, so a case
 * about that rule has to put one there — a cold document holds no Token Sets at
 * all, which is the empty module, not the Tokens module.
 */
function seedTokens(doc: WorkspaceDoc): void {
  addTestSet(doc.tokenStore, { id: 'brand', name: 'Brand', tokens: {} });
  setTestToken(doc.tokenStore, 'brand', 'brand.primary', {
    name: 'brand.primary',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
}

/** The view over a page holding a layer, so the Layers module is on screen. */
function renderView(options?: { tokens?: boolean }) {
  const fake = createFakeAgentSessionService();
  return renderWithProductData(<SidebarHarness fake={fake} />, {
    agentService: fake.service,
    setup: (doc) => {
      const page = doc.getPages()[0];
      attachSceneGraph(page!.sceneGraph);
      page!.sceneGraph.addNode({ ...createTestNode('rect'), name: 'Rect A' });
      if (options?.tokens) seedTokens(doc);
    },
  });
}

/** The card a module draws — the region wrapping it is that card's parent. */
function card(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

function regionOf(name: string): HTMLElement {
  return card(name).parentElement as HTMLElement;
}

/**
 * The Tokens module's own box — the CLAIM it makes on the column, which is
 * where its height lands. It is not the region: Tokens owns a box between the
 * two so a short palette can draw a short card inside a taller claim.
 */
function tokensBox(): HTMLElement {
  return card('Tokens').parentElement as HTMLElement;
}

function rule(name: string): HTMLElement {
  return screen.getByRole('separator', { name });
}

/**
 * The strip a rule is positioned in, and the region that strip is pinned to.
 *
 * Reached through the rule rather than through the card, because the two are
 * not always the same distance apart: a module that owns its own box (Tokens)
 * has one between its card and its region, and the strip never does.
 */
function stripOf(ruleName: string): HTMLElement {
  return rule(ruleName).parentElement as HTMLElement;
}

function regionFor(ruleName: string): HTMLElement {
  return stripOf(ruleName).parentElement as HTMLElement;
}

/** The hairline the reader sees, inside the strip they can grab. */
function line(ruleName: string): HTMLElement {
  return rule(ruleName).firstElementChild as HTMLElement;
}

/** The gap the column keeps between two cards, and the rule's own thickness. */
const COLUMN_GAP = 6;
const RULE_THICKNESS = 6;

/** Press the rule, pull it `delta` px down the screen, let go. */
async function dragRule(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  delta: number,
): Promise<void> {
  const handle = rule(name);
  await user.pointer([
    { keys: '[MouseLeft>]', target: handle, coords: { x: 10, y: 100 } },
    { target: handle, coords: { x: 10, y: 100 + delta } },
    { keys: '[/MouseLeft]', target: handle, coords: { x: 10, y: 100 + delta } },
  ]);
}

/** Press one card's right edge, pull it `delta` px right, let go. */
async function dragModuleWidth(
  user: ReturnType<typeof userEvent.setup>,
  module: 'Tasks' | 'Layers' | 'Tokens',
  delta: number,
): Promise<void> {
  const handle = rule(`Resize ${module} width`);
  await user.pointer([
    { keys: '[MouseLeft>]', target: handle, coords: { x: 264, y: 100 } },
    { target: handle, coords: { x: 264 + delta, y: 100 } },
    {
      keys: '[/MouseLeft]',
      target: handle,
      coords: { x: 264 + delta, y: 100 },
    },
  ]);
}

/** Every workspace's pinned module heights, as the reader's browser holds them. */
function storedHeights(): Record<string, Record<string, number>> {
  return editorStorage.get(EDITOR_STORAGE_KEYS.canvasModuleHeights, {});
}

async function addTask(
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Seed saved task' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Tasks' })).toBeTruthy());
}

/**
 * The observer jsdom does not have, recorded per observed element so a case can
 * say what a browser would have reported and when.
 *
 * Supplying the SEAM rather than a layout is the point: the hook measures
 * through `ResizeObserver` and `getBoundingClientRect`, and both are stubbed
 * here, so what the case actually holds is that the height reported through
 * them is the height a drag then starts from.
 */
const observed: Array<{ element: Element; report: () => void }> = [];

class TestResizeObserver {
  readonly callback: () => void;
  constructor(callback: () => void) {
    this.callback = callback;
  }
  observe(element: Element): void {
    observed.push({ element, report: this.callback });
  }
  unobserve(): void {}
  disconnect(): void {}
}

function installResizeObserver(): void {
  Reflect.set(globalThis, 'ResizeObserver', TestResizeObserver);
}

/**
 * Put `element` where a browser would have laid it out.
 *
 * Returns the spy, so a case can also count how often the layout was READ —
 * which is the only way to hold "the drag range is measured once, at
 * pointerdown" in an environment that has no layout to observe.
 */
function place(
  element: Element,
  { top = 0, height }: { top?: number; height: number },
) {
  return vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: top,
    top,
    left: 0,
    right: 264,
    bottom: top + height,
    width: 264,
    height,
    toJSON: () => ({}),
  });
}

/** Place `element` and report it through the observer, as a browser would. */
function report(
  element: Element,
  bounds: { top?: number; height: number },
): void {
  place(element, bounds);
  const entry = observed.find((candidate) => candidate.element === element);
  expect(entry).toBeDefined();
  act(() => entry!.report());
}

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  useCanvasTokensStore.setState({ requested: false });
  // The chosen Set is the editor's, not a component's, so it outlives a render.
  useActiveTokenSetStore.setState({ pickedSetId: null });
  window.localStorage.clear();
  observed.length = 0;
  Reflect.deleteProperty(globalThis, 'ResizeObserver');
  vi.restoreAllMocks();
});

describe('SidebarHomeView — module widths', () => {
  it('gives each card its own rounded right-edge handle', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });
    await addTask(user);

    expect(
      screen
        .getAllByRole('separator')
        .filter((handle) => handle.ariaOrientation === 'vertical')
        .map((handle) => handle.ariaLabel),
    ).toEqual([
      'Resize Tasks width',
      'Resize Layers width',
      'Resize Tokens width',
    ]);

    // Layers starts a little narrower than the other cards.
    const defaultWidths = { Tasks: '264px', Layers: '240px', Tokens: '264px' };
    for (const module of ['Tasks', 'Layers', 'Tokens'] as const) {
      const handle = rule(`Resize ${module} width`);
      const surfaceRegion = handle.parentElement as HTMLElement;
      const outline = handle.querySelector('[data-panel-resize-outline]');

      expect(surfaceRegion.style.width).toBe(defaultWidths[module]);
      expect(surfaceRegion.contains(card(module))).toBe(true);
      expect(handle.className).toContain('w-6');
      expect(handle.className).toContain('translate-x-1/2');
      expect(outline).toBeInstanceOf(HTMLElement);
      expect((outline as HTMLElement).style.borderRadius).toBe('12px');
    }
  });

  it('resizes only the card whose right edge is dragged', async () => {
    const { user } = await renderView();
    await addTask(user);

    const tasksRegion = rule('Resize Tasks width').parentElement as HTMLElement;
    const layersRegion = rule('Resize Layers width')
      .parentElement as HTMLElement;

    await dragModuleWidth(user, 'Tasks', DRAG_DELTA);

    expect(tasksRegion.style.width).toBe('304px');
    expect(layersRegion.style.width).toBe('240px');
    expect(rule('Resize Tasks width').getAttribute('aria-valuenow')).toBe(
      '304',
    );
    expect(rule('Resize Layers width').getAttribute('aria-valuenow')).toBe(
      '240',
    );
  });

  it('restores each chosen card width independently', async () => {
    const first = await renderView();
    await addTask(first.user);
    await dragModuleWidth(first.user, 'Tasks', DRAG_DELTA);
    await dragModuleWidth(first.user, 'Layers', -20);

    cleanup();
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });

    const second = await renderView();
    await addTask(second.user);
    expect(rule('Resize Tasks width').parentElement?.style.width).toBe('304px');
    expect(rule('Resize Layers width').parentElement?.style.width).toBe(
      '220px',
    );
  });
});

describe('SidebarHomeView — module heights', () => {
  it('sizes every module itself until a rule is dragged', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });
    await addTask(user);

    // No height anywhere: the card carries its ceiling and nothing else, and
    // the box the column measures carries nothing at all. That is what leaves
    // the automatic rules — content, ceiling, give-way order — in charge.
    expect(card('Tasks').style.height).toBe('');
    expect(card('Tasks').style.maxHeight).toBe('160px');
    expect(card('Layers').style.height).toBe('');
    expect(regionOf('Tasks').style.height).toBe('');
    expect(regionOf('Layers').style.height).toBe('');

    // And nothing has been remembered, because nothing has been said.
    expect(storedHeights()).toEqual({});
  });

  it('gives the bottom rule to whichever module is last', async () => {
    const { user } = await renderView();

    // Layers alone: it IS the bottom of the column, so its rule rides its own
    // edge. It used to have none at all — the rule was thought of as dividing
    // Layers from Tokens, so dismissing Tokens took away the only way to drag
    // the column's bottom edge.
    expect(rule('Resize Layers')).toBeTruthy();
    expect(
      screen.queryByRole('separator', { name: 'Resize Tasks' }),
    ).toBeNull();
    expect(
      screen.queryByRole('separator', { name: 'Resize Tokens' }),
    ).toBeNull();

    // Tasks arrives ABOVE Layers, so it divides rather than ends: two rules,
    // and the bottom one is still Layers'.
    await addTask(user);
    expect(rule('Resize Tasks')).toBeTruthy();
    expect(rule('Resize Layers')).toBeTruthy();
    expect(
      screen.queryByRole('separator', { name: 'Resize Tokens' }),
    ).toBeNull();
  });

  it('names each horizontal rule after the module edge it moves', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });
    await addTask(user);

    // Three rules in one column, and no two of them the same control.
    expect(
      screen
        .getAllByRole('separator')
        .filter((handle) => handle.ariaOrientation === 'horizontal')
        .map((handle) => handle.ariaLabel),
    ).toEqual(['Resize Tasks', 'Resize Layers', 'Resize Tokens']);
  });

  it('reveals rounded bottom-border affordances on Tasks and Layers', async () => {
    const { user } = await renderView();
    await addTask(user);

    for (const name of ['Resize Tasks', 'Resize Layers']) {
      const outline = rule(name).querySelector('[data-panel-resize-outline]');
      expect(outline).toBeInstanceOf(HTMLElement);
      expect((outline as HTMLElement).className).toContain('opacity-0');
      expect((outline as HTMLElement).className).toContain(
        'group-hover:opacity-100',
      );
      expect((outline as HTMLElement).style.borderRadius).toBe('12px');
    }
  });

  it('moves the Tasks/Layers divider without moving the column below it', async () => {
    const { user, doc } = await renderView();
    await addTask(user);

    expect(rule('Resize Tasks').getAttribute('aria-valuenow')).toBe(
      String(TASKS_SEED_HEIGHT),
    );

    await dragRule(user, 'Resize Tasks', -DRAG_DELTA);

    const tasks = TASKS_SEED_HEIGHT - DRAG_DELTA;
    const layers = LAYERS_SEED_HEIGHT + DRAG_DELTA;
    // The upper card gives the same space to the lower card, so the lower
    // card's bottom edge — and everything after it — stays where it was.
    expect(card('Tasks').style.height).toBe(`${tasks}px`);
    expect(card('Layers').style.height).toBe(`${layers}px`);
    expect(card('Tasks').style.maxHeight).toBe('');
    expect(rule('Resize Tasks').getAttribute('aria-valuenow')).toBe(
      String(tasks),
    );

    // Both sides were manually chosen by the one gesture, so both are pinned
    // and remembered under this workspace's own slot.
    await waitFor(() =>
      expect(storedHeights()).toEqual({
        [doc.id]: { tasks, layers },
      }),
    );
  });

  it('lets Layers grow into the space Tasks releases at the viewport limit', async () => {
    installResizeObserver();
    const { user } = await renderView();
    await addTask(user);

    report(regionOf('Tasks'), { top: 60, height: TASKS_SEED_HEIGHT });
    // Layers already reaches the column's usable bottom. Its one-panel maximum
    // is therefore exactly its current height, but moving this shared divider
    // up also moves Layers' top up and creates the space it is growing into.
    report(regionOf('Layers'), {
      top:
        window.innerHeight -
        COLUMN_BOTTOM_INSET -
        RULE_THICKNESS -
        LAYERS_SEED_HEIGHT,
      height: LAYERS_SEED_HEIGHT,
    });

    await dragRule(user, 'Resize Tasks', -DRAG_DELTA);

    expect(card('Tasks').style.height).toBe(
      `${TASKS_SEED_HEIGHT - DRAG_DELTA}px`,
    );
    expect(card('Layers').style.height).toBe(
      `${LAYERS_SEED_HEIGHT + DRAG_DELTA}px`,
    );
  });

  it('moves the Layers/Tokens divider without moving Tokens bottom edge', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user, doc } = await renderView({ tokens: true });

    await dragRule(user, 'Resize Layers', -DRAG_DELTA);

    const layers = LAYERS_SEED_HEIGHT - DRAG_DELTA;
    const tokens = TOKENS_SEED_HEIGHT + DRAG_DELTA;
    expect(card('Layers').style.height).toBe(`${layers}px`);
    expect(tokensBox().style.minHeight).toBe(`${tokens}px`);
    expect(tokensBox().style.maxHeight).toBe(`${tokens}px`);

    await waitFor(() =>
      expect(storedHeights()).toEqual({
        [doc.id]: { layers, tokens },
      }),
    );
  });

  it('moves both sides of a shared divider from the keyboard', async () => {
    const { user, doc } = await renderView();
    await addTask(user);

    rule('Resize Tasks').focus();
    await user.keyboard('{ArrowUp}');

    const tasks = TASKS_SEED_HEIGHT - 8;
    const layers = LAYERS_SEED_HEIGHT + 8;
    expect(card('Tasks').style.height).toBe(`${tasks}px`);
    expect(card('Layers').style.height).toBe(`${layers}px`);
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({ tasks, layers }),
    );
  });

  it('starts the drag where the module is, not at the height nobody chose', async () => {
    installResizeObserver();
    const { user } = await renderView();
    await addTask(user);

    // Before anything is reported there is only the seed — which is what a
    // drag would jump to if the module's real height never reached it.
    expect(rule('Resize Tasks').getAttribute('aria-valuenow')).toBe(
      String(TASKS_SEED_HEIGHT),
    );

    // A browser reports the card at a height of its own …
    const measured = 112;
    report(regionOf('Tasks'), { height: measured });
    expect(rule('Resize Tasks').getAttribute('aria-valuenow')).toBe(
      String(measured),
    );
    // … which is a MEASUREMENT, not a height: the card is still automatic and
    // nothing has been remembered.
    expect(card('Tasks').style.height).toBe('');
    expect(storedHeights()).toEqual({});

    // … and the drag moves from there, by exactly what the pointer moved.
    await dragRule(user, 'Resize Tasks', DRAG_DELTA);
    expect(card('Tasks').style.height).toBe(`${measured + DRAG_DELTA}px`);
  });

  it('pins one module without pinning its neighbours', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user, doc } = await renderView({ tokens: true });
    await addTask(user);

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);

    // Tokens seeds at its own, taller ceiling, so the same pull lands elsewhere.
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({
        tokens: TOKENS_SEED_HEIGHT + DRAG_DELTA,
      }),
    );
    // The two modules nobody dragged are untouched, in the column and in
    // storage alike.
    expect(card('Tasks').style.height).toBe('');
    expect(card('Layers').style.height).toBe('');
  });

  /**
   * The column is a fixed box, so a module that grows takes the height from
   * somewhere. For the two rules BETWEEN cards that somewhere is below them and
   * nothing above moves. For the last rule there is nothing below, and a pinned
   * module that refuses to shrink would have the column take it out of Layers —
   * whose bottom edge IS the Tokens card's top, so the reader drags the bottom
   * edge down and the card slides up instead.
   *
   * What stops that is the claim: pinned or not, the module asks the column for
   * the same floor, so the column redistributes exactly as it did and the
   * pinned height is painted past the region rather than taken from a
   * neighbour. jsdom lays nothing out, so what these cases hold is the STYLES
   * that decide the redistribution, not the redistribution itself.
   */
  it('claims no more of the column pinned than it did automatically', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });

    const tokens = regionFor('Resize Tokens');
    // Automatic: no stated minimum at all, so flexbox's own relays whatever the
    // module asks for.
    expect(tokens.style.minHeight).toBe('');
    expect(tokens.style.flexShrink).toBe('100');

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);

    // Pinned: the claim is the module's automatic floor — NOT the height the
    // reader dragged to, which is what would have been taken out of Layers.
    expect(regionFor('Resize Tokens').style.minHeight).toBe('160px');
    expect(regionFor('Resize Tokens').style.flexShrink).toBe('100');
    expect(rule('Resize Tokens').getAttribute('aria-valuenow')).toBe(
      String(TOKENS_SEED_HEIGHT + DRAG_DELTA),
    );
  });

  it('leaves the give-way order alone while nothing is pinned', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });
    await addTask(user);

    // Tokens first (100), then Layers (1), and Tasks never (0) — the factors
    // the modules themselves carried before any of this. Only Layers may be
    // squeezed past its own content, because only Layers scrolls.
    expect(regionFor('Resize Tasks').style.flexShrink).toBe('0');
    expect(regionFor('Resize Layers').style.flexShrink).toBe('1');
    expect(regionFor('Resize Tokens').style.flexShrink).toBe('100');

    expect(regionFor('Resize Tasks').style.minHeight).toBe('');
    expect(regionFor('Resize Layers').style.minHeight).toBe('0px');
    expect(regionFor('Resize Tokens').style.minHeight).toBe('');
  });

  it('holds the give-way order while a neighbour is pinned', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });
    await addTask(user);

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);

    // Nothing about the modules ABOVE the pinned one changed: same factors,
    // same minimum, so the column has the same answer to give.
    expect(regionFor('Resize Tasks').style.flexShrink).toBe('0');
    expect(regionFor('Resize Tasks').style.minHeight).toBe('');
    expect(regionFor('Resize Layers').style.flexShrink).toBe('1');
    expect(regionFor('Resize Layers').style.minHeight).toBe('0px');
  });

  /**
   * ## Where a drag has to stop
   *
   * A pinned module refuses to shrink and paints past its region, so nothing in
   * the layout stops it — the bound is the only thing that does, and it has to
   * be measured, because where a module's top edge sits depends on the document
   * above it and the window around it.
   *
   * What it is measured TO is the subject of these three. The column stops
   * short of the window to clear the toolbar, and every module under the one
   * being dragged has a floor it must keep. A bound taken to the window's
   * bottom ignores both, which is one card over the toolbar and one card shoved
   * off the end of the column.
   */
  it('stops a drag at the column’s own bottom, not at the window’s', async () => {
    const { user } = await renderView();
    await addTask(user);

    // Layers is last here, so nothing below it reserves anything: the only
    // thing between it and the window's bottom is the column's own clearance.
    const room = 300;
    place(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: LAYERS_SEED_HEIGHT,
    });

    await dragRule(user, 'Resize Layers', DRAG_DELTA);

    // 300 down to the window's bottom, less the 80 the column stops short by,
    // less the rule's own thickness so all of it stays grabbable — 214. Taken
    // to the WINDOW it would have been 294, and the last 80px of the card would
    // have been drawn over the toolbar.
    expect(card('Layers').style.height).toBe(
      `${room - COLUMN_BOTTOM_INSET - RULE_THICKNESS}px`,
    );
  });

  it('lets a pinned card paint past the column when nothing is under it', async () => {
    const { user } = await renderView();
    await addTask(user);

    // Layers ENDS the column here. Refusing to shrink is what lets it overflow
    // the box the column gave it and paint past the column's bottom, over the
    // canvas — which is what dragging its bottom edge down has to mean.
    place(regionFor('Resize Layers'), {
      top: window.innerHeight - 400,
      height: LAYERS_SEED_HEIGHT,
    });
    await dragRule(user, 'Resize Layers', DRAG_DELTA);

    expect(card('Layers').className).toContain('shrink-0');
  });

  it('keeps a pinned card inside its box when a card sits under it', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });

    place(regionFor('Resize Layers'), {
      top: window.innerHeight - 600,
      height: LAYERS_SEED_HEIGHT,
    });
    await dragRule(user, 'Resize Layers', DRAG_DELTA);

    // The same refusal that is right at the bottom paints straight over the
    // card below it anywhere else — Layers ran on underneath the Tokens
    // module, its rows showing past both of that card's edges. Pinned or not,
    // a module with something below stays inside its box; the drag range is
    // what keeps its height honest there.
    expect(card('Layers').className).not.toContain('shrink-0');
  });

  it('stops the shared divider at Tokens hard minimum', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });

    const room = 760;
    place(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: LAYERS_SEED_HEIGHT,
    });

    await dragRule(user, 'Resize Layers', 400);

    // Their outer footprint stays fixed. Layers may therefore take everything
    // Tokens can give, but no more than leaves Tokens at its hard 68px minimum.
    expect(card('Layers').style.height).toBe(
      `${LAYERS_SEED_HEIGHT + TOKENS_SEED_HEIGHT - MODULE_MIN_HEIGHT}px`,
    );
    expect(tokensBox().style.minHeight).toBe(`${MODULE_MIN_HEIGHT}px`);
  });

  it('does not take space from a lower card already at its minimum', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });

    // The reader makes the Tokens card as short as a card may be.
    await dragRule(user, 'Resize Tokens', -400);
    expect(tokensBox().style.maxHeight).toBe(`${MODULE_MIN_HEIGHT}px`);
    // And it claims that of the column, rather than the automatic floor it no
    // longer stands on.
    expect(regionFor('Resize Tokens').style.minHeight).toBe(
      `${MODULE_MIN_HEIGHT}px`,
    );

    const room = 760;
    place(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: LAYERS_SEED_HEIGHT,
    });

    await dragRule(user, 'Resize Layers', 400);

    // This is now a shared divider. Tokens is already at its hard minimum, so
    // it cannot give Layers another pixel and their common bottom stays fixed.
    expect(card('Layers').style.height).toBe(`${LAYERS_SEED_HEIGHT}px`);
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe(
      String(LAYERS_SEED_HEIGHT),
    );
  });

  /**
   * ## Taste bounds the height nobody chose, and nothing else
   *
   * A ceiling says how much of a module anyone would WANT to see. Dragging the
   * rule is the reader saying otherwise, so a ceiling that bounds the drag
   * answers a question the reader has already answered — and, being a constant,
   * it cannot know how much room is beside it.
   *
   * Measured in the product: on a 1400px window the Tasks ceiling of 480
   * stopped that rule dead with 668px of column left empty below it.
   */
  it('lets a drag past the height taste would have chosen', async () => {
    const { user } = await renderView();
    await addTask(user);

    const room = 700;
    place(regionFor('Resize Tasks'), {
      top: window.innerHeight - room,
      height: TASKS_SEED_HEIGHT,
    });

    await dragRule(user, 'Resize Tasks', 600);

    // The divider may take everything Layers can give above its hard minimum.
    // That is well past Tasks' automatic 160px ceiling, without moving the
    // bottom edge shared by Layers and the rest of the column.
    const reach = TASKS_SEED_HEIGHT + LAYERS_SEED_HEIGHT - MODULE_MIN_HEIGHT;
    expect(card('Tasks').style.height).toBe(`${reach}px`);
    expect(rule('Resize Tasks').getAttribute('aria-valuemax')).toBe(
      String(reach),
    );
  });

  it('reports the shared range when a module appears below it', async () => {
    // Tokens seeded in the document, but not yet asked onto the canvas.
    const { user } = await renderView({ tokens: true });

    const room = 760;
    place(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: LAYERS_SEED_HEIGHT,
    });
    act(() => window.dispatchEvent(new Event('resize')));

    // Nothing below but the column's own clearance.
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe(
      String(room - COLUMN_BOTTOM_INSET - RULE_THICKNESS),
    );

    // The Tokens module arrives under it. No window resize, no observer — this
    // file installs none here — so the reserve is the only thing that moved.
    act(() => useCanvasTokensStore.setState({ requested: true }));

    const sharedMax =
      LAYERS_SEED_HEIGHT + TOKENS_SEED_HEIGHT - MODULE_MIN_HEIGHT;
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe(
      String(sharedMax),
    );

    // And the drag lands where the rule says it does.
    await dragRule(user, 'Resize Layers', 400);
    expect(card('Layers').style.height).toBe(`${sharedMax}px`);
  });

  it('brings a stored height back within reach of a smaller window', async () => {
    const { user, doc } = await renderView();
    await addTask(user);
    await dragRule(user, 'Resize Tasks', DRAG_DELTA);

    const pinned = TASKS_SEED_HEIGHT + DRAG_DELTA;
    const layers = LAYERS_SEED_HEIGHT - DRAG_DELTA;
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({ tasks: pinned, layers }),
    );

    cleanup();
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });

    // The same workspace, arrived at again — and then the window shrinks under
    // it until there is less room below the module than it was left at.
    const fake = createFakeAgentSessionService();
    const reopened = await renderWithProductData(<SidebarHarness fake={fake} />, {
      agentService: fake.service,
      workspaceId: doc.id,
      setup: (reopenedDoc) => {
        const page = reopenedDoc.getPages()[0];
        attachSceneGraph(page!.sceneGraph);
        page!.sceneGraph.addNode({ ...createTestNode('rect'), name: 'Rect A' });
      },
    });
    await addTask(reopened.user);

    expect(card('Tasks').style.height).toBe(`${pinned}px`);

    const room = 300;
    place(regionFor('Resize Tasks'), {
      top: window.innerHeight - room,
      height: pinned,
    });
    act(() => window.dispatchEvent(new Event('resize')));

    // Corrected without a gesture, against the SAME bound a drag is held to —
    // the column's bottom and Layers' floor below it. A rule off the bottom of
    // the screen is the one state the reader has no way out of, since the rule
    // is the way out.
    expect(card('Tasks').style.height).toBe(
      `${room - COLUMN_BOTTOM_INSET - (MODULE_MIN_HEIGHT + COLUMN_GAP) - RULE_THICKNESS}px`,
    );
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({
        tasks:
          room -
          COLUMN_BOTTOM_INSET -
          (MODULE_MIN_HEIGHT + COLUMN_GAP) -
          RULE_THICKNESS,
        layers,
      }),
    );
  });

  /**
   * ## And re-checked whenever the layout moves under it
   *
   * A pinned height refuses to shrink, so it goes on standing over space the
   * column has given away the moment something ABOVE it grows. A window resize
   * is not the only way that happens — a chat arriving in Tasks and the rule
   * above being dragged both do it — and for a while those were the only two
   * moments anything re-checked.
   *
   * What jsdom can and cannot drive here is worth being exact about. The CAUSE
   * is real in these cases: a task is genuinely added, a neighbouring rule is
   * genuinely dragged. The CONSEQUENCE — the column pushing this module's top
   * edge down — is not, because jsdom lays nothing out. So the browser's answer
   * arrives through the `ResizeObserver` stub, which is precisely the seam the
   * trigger consumes: the module's own box, reported at its new place.
   */
  it('brings a pinned height back when a module above it reports its growth', async () => {
    installResizeObserver();
    const { user } = await renderView();

    // Layers alone, pinned, with room to spare — nothing below it but the
    // column's own bottom.
    place(regionFor('Resize Layers'), {
      top: 100,
      height: LAYERS_SEED_HEIGHT,
    });
    await dragRule(user, 'Resize Layers', DRAG_DELTA);
    const pinned = LAYERS_SEED_HEIGHT + DRAG_DELTA;
    expect(card('Layers').style.height).toBe(`${pinned}px`);

    // A chat arrives. Tasks is a whole module above Layers now, so the column
    // pushes Layers down. The browser certainly reports that Tasks GREW; it
    // does not owe Layers a resize notification merely because Layers MOVED.
    // Put Layers at its new top edge, but report only the box that changed its
    // own content-driven size.
    await addTask(user);
    const room = 300;
    place(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: pinned,
    });
    report(regionOf('Tasks'), { height: 102 });

    // Corrected to the range it now has, with nobody dragging anything. Left
    // alone it would still be 360, i.e. 146px past the bottom of the column and
    // straight over the toolbar.
    const corrected = room - COLUMN_BOTTOM_INSET - RULE_THICKNESS;
    expect(card('Layers').style.height).toBe(`${corrected}px`);

    // And it SETTLES there. The correction changes the card, which re-lays out
    // the region, which reports again — so the second pass has to be a no-op or
    // the card walks itself down a step at a time. It is, because the bound is
    // measured from this module's TOP edge, which its own height cannot move.
    report(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: corrected,
    });
    expect(card('Layers').style.height).toBe(`${corrected}px`);
  });

  it('keeps both sides on the frozen shared range while its rule is held', async () => {
    installResizeObserver();
    const { user } = await renderView();
    await addTask(user);

    place(regionFor('Resize Layers'), {
      top: 200,
      height: LAYERS_SEED_HEIGHT,
    });
    await dragRule(user, 'Resize Layers', DRAG_DELTA);
    const pinned = LAYERS_SEED_HEIGHT + DRAG_DELTA;
    expect(card('Layers').style.height).toBe(`${pinned}px`);

    // The reader now grabs their shared rule and pulls it down, and keeps
    // holding it: Tasks grows by exactly what Layers gives back.
    place(regionFor('Resize Tasks'), { top: 60, height: TASKS_SEED_HEIGHT });
    const above = rule('Resize Tasks');
    await user.pointer([
      { keys: '[MouseLeft>]', target: above, coords: { x: 10, y: 100 } },
      { target: above, coords: { x: 10, y: 180 } },
    ]);

    const room = 300;
    report(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: pinned,
    });

    // A layout report during the gesture cannot make the lower side chase the
    // moving layout: both ranges belong to this one gesture and remain frozen
    // until release.
    expect(card('Layers').style.height).toBe(`${pinned - 80}px`);

    await user.pointer([
      { keys: '[/MouseLeft]', target: above, coords: { x: 10, y: 180 } },
    ]);
  });

  it('leaves its own height alone while its OWN rule is held', async () => {
    installResizeObserver();
    const { user } = await renderView();

    place(regionFor('Resize Layers'), {
      top: 100,
      height: LAYERS_SEED_HEIGHT,
    });

    const own = rule('Resize Layers');
    await user.pointer([
      { keys: '[MouseLeft>]', target: own, coords: { x: 10, y: 100 } },
      { target: own, coords: { x: 10, y: 100 + DRAG_DELTA } },
    ]);
    const pinned = LAYERS_SEED_HEIGHT + DRAG_DELTA;
    expect(card('Layers').style.height).toBe(`${pinned}px`);

    // The card just grew, so the region is re-laid-out under the pointer and
    // the browser reports it — from a place that would put this very height out
    // of range. Mid-gesture that has to change NOTHING. The range was frozen at
    // pointerdown so the drag could not be measured against the layout it is
    // producing, and a re-check firing here would put that feedback loop back
    // through the other door.
    const room = 300;
    report(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: pinned,
    });
    expect(card('Layers').style.height).toBe(`${pinned}px`);

    // Released — and the very next report is honoured, so the height is checked
    // rather than merely postponed.
    await user.pointer([
      {
        keys: '[/MouseLeft]',
        target: own,
        coords: { x: 10, y: 100 + DRAG_DELTA },
      },
    ]);
    report(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: pinned,
    });
    expect(card('Layers').style.height).toBe(
      `${room - COLUMN_BOTTOM_INSET - RULE_THICKNESS}px`,
    );
  });

  /**
   * The bound depends on where the dragged module's top edge sits, and a drag
   * can move that edge. Re-deriving it per pointer move measures it against the
   * layout the same gesture is producing — the card feeds back and walks down
   * to its floor with the reader still holding the rule.
   *
   * So the range is measured ONCE, at pointerdown, and held. jsdom lays nothing
   * out, but it can say how often the layout was READ, which is exactly the
   * claim.
   */
  it('reads the layout once per gesture, not once per pointer move', async () => {
    const { user } = await renderView();
    await addTask(user);

    const measure = place(regionFor('Resize Tasks'), {
      top: 200,
      height: TASKS_SEED_HEIGHT,
    });
    measure.mockClear();

    const handle = rule('Resize Tasks');
    await user.pointer([
      { keys: '[MouseLeft>]', target: handle, coords: { x: 10, y: 100 } },
      { target: handle, coords: { x: 10, y: 120 } },
      { target: handle, coords: { x: 10, y: 140 } },
      { target: handle, coords: { x: 10, y: 160 } },
      { keys: '[/MouseLeft]', target: handle, coords: { x: 10, y: 160 } },
    ]);

    // Once — at pointerdown, over the layout the gesture started from.
    expect(measure).toHaveBeenCalledTimes(1);
    // And the gesture still landed exactly where the pointer did.
    expect(card('Tasks').style.height).toBe(`${TASKS_SEED_HEIGHT + 60}px`);
  });

  /**
   * A rule that advertises one range and enforces another is describing a
   * control the reader does not have — and to a reader on a screen reader, the
   * advertised one is the only one there is.
   */
  it('reports the range the drag enforces, not the one taste declares', async () => {
    const { user } = await renderView();
    await addTask(user);

    const room = 468;
    place(regionFor('Resize Tasks'), {
      top: window.innerHeight - room,
      height: TASKS_SEED_HEIGHT,
    });
    act(() => window.dispatchEvent(new Event('resize')));

    // A shared divider keeps the pair's outer footprint fixed, so its range is
    // their current total less Layers' hard minimum — not a taste ceiling and
    // not a second measurement to the window bottom.
    expect(rule('Resize Tasks').getAttribute('aria-valuemax')).toBe(
      String(TASKS_SEED_HEIGHT + LAYERS_SEED_HEIGHT - MODULE_MIN_HEIGHT),
    );
    expect(rule('Resize Tasks').getAttribute('aria-valuemin')).toBe(
      String(MODULE_MIN_HEIGHT),
    );
  });

  /**
   * ## A module with nothing to scale
   *
   * An empty Tokens card holds one sentence. There is nothing in it to be
   * taller or shorter, so there is nothing for a rule to say — and three rules
   * written for a card with content used to collide over it: the region claimed
   * a floor while pinned, the module's own box dropped that floor when the list
   * was empty, and the card stretched to fill a box whose size came from the
   * card. Offering no rule at all removes the whole class rather than the
   * symptom.
   */
  it('offers no rule while it has nothing to scale', async () => {
    useCanvasTokensStore.setState({ requested: true });
    await renderView();

    // The card is still there — it has to say WHY it is empty.
    expect(card('Tokens')).toBeTruthy();
    expect(
      screen.queryByRole('separator', { name: 'Resize Tokens' }),
    ).toBeNull();
  });

  it('leaves the bottom-most rule with the module above an empty one', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView();
    await addTask(user);

    // Tokens is on screen and last, but carries no rule — so the column's
    // bottom-most rule is Layers', and the reader can still divide the stack.
    expect(
      screen
        .getAllByRole('separator')
        .filter((handle) => handle.ariaOrientation === 'horizontal')
        .map((handle) => handle.ariaLabel),
    ).toEqual(['Resize Tasks', 'Resize Layers']);

    // It belongs to Layers, not to a synthetic surface joining Layers and the
    // empty Tokens card, so its visible affordance stays on Layers' own border.
    expect(stripOf('Resize Layers').style.bottom).toBe('0px');
  });

  it('ignores an empty module’s stored height without forgetting it', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user, doc } = await renderView({ tokens: true });

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);
    const pinned = TOKENS_SEED_HEIGHT + DRAG_DELTA;
    expect(tokensBox().style.maxHeight).toBe(`${pinned}px`);
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({ tokens: pinned }),
    );

    // The Set is switched off, so the module has a sentence where its palette
    // was — the same state a reader reaches by deleting the last Token.
    act(() => {
      doc.tokenStore.setTokenSetStatus('brand', 'disabled');
    });

    expect(
      screen.queryByRole('separator', { name: 'Resize Tokens' }),
    ).toBeNull();
    // Sizing itself again: its ceiling back, no floor held for a palette that
    // is not there, and no stretch to fill a height nobody is asking for now.
    expect(tokensBox().style.maxHeight).toBe(`${TOKENS_SEED_HEIGHT}px`);
    expect(tokensBox().style.minHeight).toBe('');
    expect(card('Tokens').className).not.toContain('flex-1');
    // Ignored while empty — not deleted. Content can come back.
    expect(storedHeights()[doc.id]).toEqual({ tokens: pinned });

    // And it does, with the reader's arrangement still on it.
    act(() => {
      doc.tokenStore.setTokenSetStatus('brand', 'enabled');
    });
    expect(rule('Resize Tokens')).toBeTruthy();
    expect(tokensBox().style.maxHeight).toBe(`${pinned}px`);
  });

  it('keeps a shared divider on the upper card’s own bottom border', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });
    await addTask(user);

    const strip = stripOf('Resize Tasks');
    expect(strip.style.height).toBe(`${RULE_THICKNESS}px`);
    expect(strip.style.bottom).toBe('0px');
    expect(line('Resize Tasks').style.top).toBe('');
    expect(line('Resize Tasks').className).toContain('top-1/2');
  });

  it('draws the last module’s rule on its own bottom edge', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });

    // No gap under the last module to centre in — the canvas is not a card —
    // so the rule IS the edge, drawn where the handle sits rather than across
    // its middle.
    expect(stripOf('Resize Tokens').style.bottom).toBe('0px');
    expect(line('Resize Tokens').className).toContain('top-1/2');

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);

    // Pinned, the card paints past a region the column has squeezed, so the
    // rule is measured from the top instead — still the card's bottom edge.
    const pinned = TOKENS_SEED_HEIGHT + DRAG_DELTA;
    expect(stripOf('Resize Tokens').style.top).toBe(
      `${pinned - RULE_THICKNESS}px`,
    );
    expect(stripOf('Resize Tokens').style.bottom).toBe('');
  });

  it('keeps one workspace’s heights out of another’s column', async () => {
    const first = await renderView();
    await addTask(first.user);
    await dragRule(first.user, 'Resize Tasks', DRAG_DELTA);

    const pinned = TASKS_SEED_HEIGHT + DRAG_DELTA;
    const layers = LAYERS_SEED_HEIGHT - DRAG_DELTA;
    await waitFor(() =>
      expect(storedHeights()[first.doc.id]).toEqual({ tasks: pinned, layers }),
    );

    cleanup();
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });

    // A different document, in the same browser, with the first one's height
    // still in storage beside it.
    const second = await renderView();
    await addTask(second.user);

    expect(second.doc.id).not.toBe(first.doc.id);
    expect(card('Tasks').style.height).toBe('');
    expect(card('Tasks').style.maxHeight).toBe('160px');
    expect(rule('Resize Tasks').getAttribute('aria-valuenow')).toBe(
      String(TASKS_SEED_HEIGHT),
    );
    // …and the first document's arrangement is still there to go back to.
    expect(storedHeights()[first.doc.id]).toEqual({ tasks: pinned, layers });
  });

  it('re-opens a workspace on the height it was left at after an immediate close', async () => {
    const { user, doc } = await renderView();
    await addTask(user);
    await dragRule(user, 'Resize Tasks', DRAG_DELTA);

    const pinned = TASKS_SEED_HEIGHT + DRAG_DELTA;
    const layers = LAYERS_SEED_HEIGHT - DRAG_DELTA;
    // Closing immediately after pointer-up must not cancel the pending
    // persistence write for either panel moved by the shared divider.
    cleanup();
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });

    const fake = createFakeAgentSessionService();
    const reopened = await renderWithProductData(<SidebarHarness fake={fake} />, {
      agentService: fake.service,
      workspaceId: doc.id,
      setup: (reopenedDoc) => {
        const page = reopenedDoc.getPages()[0];
        attachSceneGraph(page!.sceneGraph);
        page!.sceneGraph.addNode({ ...createTestNode('rect'), name: 'Rect A' });
      },
    });
    await addTask(reopened.user);

    // Pinned on arrival — no drag, no measurement, just the height the reader
    // left behind.
    expect(card('Tasks').style.height).toBe(`${pinned}px`);
    expect(card('Tasks').style.maxHeight).toBe('');
    expect(card('Layers').style.height).toBe(`${layers}px`);
  });
});
