/**
 * The canvas column's drag rules: that they are not there until there is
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
 * observable in this file: no case here can tell you the Layers card came out
 * 412px tall, and none claims to.
 *
 * What IS observable is the seam the sizing runs through. The hook learns a
 * module's height from a `ResizeObserver` and `getBoundingClientRect`, and both
 * are supplied below, so a case can say what a browser would have reported and
 * then hold the consequence, which is how "the drag starts where the module
 * is" is covered rather than reasoned about. Where nothing is reported, the
 * hook's documented seed stands in, and the arithmetic is stated against it.
 */
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { WorkSpaceHarness } from './_workSpaceHarness';
import type userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import { RouterProvider } from '@/navigation/RouterProvider';
import { PANEL_CARD_CLOSED_WIDTH } from '@/shared/app-shell';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { renderWithProductData } from '../../../_test-utils';
import { addTestSet, setTestToken } from '../../../_tokenTestUtils';

/**
 * Tokens seeds at its own, taller ceiling: three groups of swatches; Layers
 * borrows the same number.
 */
const TOKENS_SEED_HEIGHT = 327;
const LAYERS_SEED_HEIGHT = TOKENS_SEED_HEIGHT;
const DRAG_DELTA = 40;

/**
 * The declared floors a drag has to leave for whatever sits below it, and the
 * clearance the column keeps from the window's bottom: 80 for the toolbar, and
 * the container's own 6px margin.
 *
 * Restated here rather than imported on purpose: these are the numbers the
 * arithmetic below is checked AGAINST, and a test that imported them would
 * agree with the source however either of them changed.
 */
const COLUMN_BOTTOM_INSET = 86;
const MODULE_MIN_HEIGHT = 74;

function SidebarHarness() {
  return (
    <RouterProvider>
      <WorkSpaceHarness>
        <SidebarHomeView />
      </WorkSpaceHarness>
    </RouterProvider>
  );
}

/**
 * A Token Set with something in it.
 *
 * The Tokens module has a rule only where it has a palette to scale, so a case
 * about that rule has to put one there: a cold document holds no Token Sets at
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
function renderView(options?: {
  tokens?: boolean;
  layers?: number;
  workspaceId?: string;
}) {
  return renderWithProductData(<SidebarHarness />, {
    routed: true,
    workspaceId: options?.workspaceId,
    setup: (doc) => {
      const page = doc.getPages()[0];
      attachSceneGraph(page!.sceneGraph);
      for (let i = 0; i < (options?.layers ?? 1); i++)
        page!.sceneGraph.addNode({
          ...createTestNode('rect'),
          name: `Rect ${i + 1}`,
        });
      if (options?.tokens) seedTokens(doc);
    },
  });
}

/** The card a module draws. */
function card(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

/** The box that narrows the Layers card to its heading once it is closed. */
function layersFold(): HTMLElement {
  return card('Layers').parentElement as HTMLElement;
}

function layersRegion(): HTMLElement {
  return layersFold().parentElement as HTMLElement;
}

/**
 * The Tokens module's own box: the CLAIM it makes on the column, which is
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

function heightRuleNames(): Array<string | null> {
  return screen
    .getAllByRole('separator')
    .filter((handle) => handle.ariaOrientation === 'horizontal')
    .map((handle) => handle.ariaLabel);
}

function expectModuleWidth(module: 'Layers' | 'Tokens', width: number): void {
  const handle = rule(`Resize ${module} width`);
  expect(handle.ariaOrientation).toBe('vertical');
  expect(handle.getAttribute('aria-valuenow')).toBe(String(width));
  expect(handle.parentElement?.style.width).toBe(`${width}px`);
  expect(handle.parentElement?.contains(card(module))).toBe(true);
}

/** The gap the column keeps between two cards, and the rule's own thickness. */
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
  module: 'Layers' | 'Tokens',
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
 * Returns the spy, so a case can also count how often the layout was READ,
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

// The Layers card starts closed; these cases are about its open height.
beforeEach(() => useEditorChromeStore.getState().update({ layersOpen: true }));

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

describe('SidebarHomeView: module widths', () => {
  it('restores independently dragged widths and the first pinned height after immediate close, then collapses Layers', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const first = await renderView({ tokens: true });
    expect(
      screen
        .getAllByRole('separator')
        .filter((handle) => handle.ariaOrientation === 'vertical')
        .map((handle) => handle.ariaLabel),
    ).toEqual(['Resize Layers width', 'Resize Tokens width']);
    expectModuleWidth('Layers', 280);
    expectModuleWidth('Tokens', 280);

    await dragModuleWidth(first.user, 'Tokens', DRAG_DELTA);
    expectModuleWidth('Tokens', 320);
    const outline = rule('Resize Tokens width').querySelector<HTMLElement>(
      '[data-panel-resize-outline]',
    );
    expect(outline?.style.width).toBe('320px');
    expect(outline?.style.borderRadius).toBe('10px');
    expectModuleWidth('Layers', 280);
    await dragModuleWidth(first.user, 'Layers', -20);
    expectModuleWidth('Layers', 260);
    expectModuleWidth('Tokens', 320);

    // Layers is the last card for its first height drag. Unmount immediately
    // after release so the initial pin must survive closing the workspace.
    act(() => useCanvasTokensStore.setState({ requested: false }));
    expect(card('Layers').style.height).toBe('');
    expect(storedHeights()).toEqual({});
    await dragRule(first.user, 'Resize Layers', DRAG_DELTA);
    expect(card('Layers').classList.contains('shrink-0')).toBe(true);
    first.unmount();
    await first.doc.destroy();

    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
    useCanvasTokensStore.setState({ requested: true });
    const reopened = await renderView({
      workspaceId: first.doc.id,
      tokens: true,
    });
    expect(reopened.doc).not.toBe(first.doc);
    expect(reopened.doc.id).toBe(first.doc.id);
    expectModuleWidth('Tokens', 320);
    expectModuleWidth('Layers', 260);
    const pinned = LAYERS_SEED_HEIGHT + DRAG_DELTA;
    expect(card('Layers').style.height).toBe(`${pinned}px`);
    expect(card('Layers').classList.contains('shrink-0')).toBe(false);
    await waitFor(() =>
      expect(storedHeights()).toEqual({ [first.doc.id]: { layers: pinned } }),
    );

    await dragModuleWidth(reopened.user, 'Layers', 60);
    expectModuleWidth('Layers', 320);
    const toggle = screen.getByRole('button', { name: 'Layers' });
    await reopened.user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // Closed, the card narrows to its heading; the reader's width is kept.
    await waitFor(() =>
      expect(layersFold().style.width).toBe(`${PANEL_CARD_CLOSED_WIDTH}px`),
    );
    expect(card('Layers').style.height).toBe('');
    expect(
      screen.queryByRole('separator', { name: /^Resize Layers/ }),
    ).toBeNull();

    await reopened.user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expectModuleWidth('Layers', 320);
    await waitFor(() => expect(layersFold().style.width).toBe('320px'));
    expect(card('Layers').style.height).toBe(`${pinned}px`);
    expect(rule('Resize Layers').ariaOrientation).toBe('horizontal');

    reopened.unmount();
    await reopened.doc.destroy();
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
    useCanvasTokensStore.setState({ requested: false });
    const other = await renderView();
    expect(other.doc.id).not.toBe(first.doc.id);
    expect(card('Layers').style.height).toBe('');
    expect(storedHeights()).toEqual({ [first.doc.id]: { layers: pinned } });
    other.unmount();
    await other.doc.destroy();
  });
});

describe('SidebarHomeView: module heights', () => {
  it('caps Layers at its full tree height and shrinks a pinned card when rows disappear', async () => {
    installResizeObserver();
    const { user, doc } = await renderView({ layers: 20 });
    const heading = screen.getByRole('heading', { name: 'Layers' });
    const tree = screen.getByRole('tree');
    const rows = tree.firstElementChild!;
    report(heading, { height: 28 });
    report(rows, { height: 600 });
    // The heading, the rows and 4px under the last slot.
    report(layersRegion(), { height: 632 });
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe('632');
    await dragRule(user, 'Resize Layers', 40);
    expect(card('Layers').style.height).toBe('');
    await dragRule(user, 'Resize Layers', -300);
    expect(card('Layers').style.height).toBe('332px');
    expect(storedHeights()[doc.id]?.layers).toBe(332);

    const graph = doc.getPages()[0]!.sceneGraph;
    act(() => {
      for (const id of graph.getRootIds().slice(2)) graph.removeNode(id);
    });
    report(rows, { height: 64 });
    expect(card('Layers').style.height).toBe('96px');
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe('96');
    await dragRule(user, 'Resize Layers', 100);
    expect(card('Layers').style.height).toBe('96px');

    act(() => graph.removeNode(graph.getRootIds()[1]!));
    report(rows, { height: 36 });
    expect(card('Layers').style.height).toBe('68px');
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe('68');
    expect(storedHeights()[doc.id]?.layers).toBe(332);

    act(() => {
      for (let i = 0; i < 19; i++) graph.addNode(createTestNode('rect'));
    });
    report(rows, { height: 600 });
    expect(card('Layers').style.height).toBe('332px');
  });

  it('moves an untouched shared divider by equal and opposite amounts and persists both heights', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user, doc } = await renderView({ tokens: true });
    expect(card('Layers').style.height).toBe('');
    expect(regionFor('Resize Tokens').style.minHeight).toBe('');
    expect(tokensBox().style.minHeight).toBe('160px');
    expect(storedHeights()).toEqual({});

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

  it('starts the drag where the module is, not at the height nobody chose', async () => {
    installResizeObserver();
    const { user } = await renderView();

    // Before anything is reported there is only the seed, which is what a
    // drag would jump to if the module's real height never reached it.
    expect(rule('Resize Layers').getAttribute('aria-valuenow')).toBe(
      String(LAYERS_SEED_HEIGHT),
    );

    // A browser reports the card at a height of its own …
    const measured = 112;
    report(layersRegion(), { height: measured });
    expect(rule('Resize Layers').getAttribute('aria-valuenow')).toBe(
      String(measured),
    );
    // … which is a MEASUREMENT, not a height: the card is still automatic and
    // nothing has been remembered.
    expect(card('Layers').style.height).toBe('');
    expect(storedHeights()).toEqual({});

    // … and the drag moves from there, by exactly what the pointer moved.
    await dragRule(user, 'Resize Layers', DRAG_DELTA);
    expect(card('Layers').style.height).toBe(`${measured + DRAG_DELTA}px`);
  });

  it('offers the Tokens rail only for a palette and restores its own pinned bounds after it empties', async () => {
    const { user, doc } = await renderView();
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(heightRuleNames()).toEqual(['Resize Layers']);

    act(() => useCanvasTokensStore.setState({ requested: true }));
    expect(heightRuleNames()).toEqual(['Resize Layers']);
    expect(stripOf('Resize Layers').style.height).toBe(`${RULE_THICKNESS}px`);
    expect(stripOf('Resize Layers').style.bottom).toBe('0px');
    expect(tokensBox().style.maxHeight).toBe(`${TOKENS_SEED_HEIGHT}px`);
    expect(tokensBox().style.minHeight).toBe('');

    act(() => seedTokens(doc));
    expect(heightRuleNames()).toEqual(['Resize Layers', 'Resize Tokens']);
    expect(card('Layers').style.height).toBe('');
    expect(layersRegion().style.height).toBe('');
    expect(tokensBox().style.maxHeight).toBe(`${TOKENS_SEED_HEIGHT}px`);
    expect(tokensBox().style.minHeight).toBe('160px');
    expect(storedHeights()).toEqual({});

    // Tokens gives way before Layers. Only Layers may shrink past its content.
    expect(regionFor('Resize Layers').style.flexShrink).toBe('1');
    expect(regionFor('Resize Layers').style.minHeight).toBe('0px');
    expect(regionFor('Resize Tokens').style.flexShrink).toBe('100');
    expect(regionFor('Resize Tokens').style.minHeight).toBe('');
    expect(stripOf('Resize Tokens').style.bottom).toBe('0px');

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);

    const pinned = TOKENS_SEED_HEIGHT + DRAG_DELTA;
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({ tokens: pinned }),
    );
    expect(card('Layers').style.height).toBe('');
    expect(regionFor('Resize Layers').style.flexShrink).toBe('1');
    expect(regionFor('Resize Layers').style.minHeight).toBe('0px');
    // A tall pinned card still claims only its normal floor in the column.
    expect(regionFor('Resize Tokens').style.minHeight).toBe('160px');
    expect(regionFor('Resize Tokens').style.flexShrink).toBe('100');
    expect(rule('Resize Tokens').getAttribute('aria-valuenow')).toBe(
      String(pinned),
    );
    expect(tokensBox().style.minHeight).toBe(`${pinned}px`);
    expect(tokensBox().style.maxHeight).toBe(`${pinned}px`);
    expect(stripOf('Resize Tokens').style.top).toBe(
      `${pinned - RULE_THICKNESS}px`,
    );
    expect(stripOf('Resize Tokens').style.bottom).toBe('');

    // The Set is switched off, so the module has a sentence where its palette
    // was: the same state a reader reaches by deleting the last Token.
    act(() => {
      doc.tokenStore.setTokenSetStatus('brand', 'disabled');
    });

    expect(
      screen.queryByRole('separator', { name: 'Resize Tokens' }),
    ).toBeNull();
    expect(heightRuleNames()).toEqual(['Resize Layers']);
    expect(stripOf('Resize Layers').style.bottom).toBe('0px');
    // The empty palette returns to its automatic bounds without taking a floor.
    expect(tokensBox().style.maxHeight).toBe(`${TOKENS_SEED_HEIGHT}px`);
    expect(tokensBox().style.minHeight).toBe('');
    expect(card('Tokens').classList.contains('flex-1')).toBe(false);
    // Ignored while empty: not deleted. Content can come back.
    expect(storedHeights()[doc.id]).toEqual({ tokens: pinned });

    // And it does, with the reader's arrangement still on it.
    act(() => {
      doc.tokenStore.setTokenSetStatus('brand', 'enabled');
    });
    expect(heightRuleNames()).toEqual(['Resize Layers', 'Resize Tokens']);
    expect(rule('Resize Tokens').getAttribute('aria-valuenow')).toBe(
      String(pinned),
    );
    expect(tokensBox().style.minHeight).toBe(`${pinned}px`);
    expect(tokensBox().style.maxHeight).toBe(`${pinned}px`);
    expect(stripOf('Resize Tokens').style.top).toBe(
      `${pinned - RULE_THICKNESS}px`,
    );
  });

  it('stops a drag at the column’s own bottom, not at the window’s', async () => {
    const { user } = await renderView();

    // Layers is last here, so nothing below it reserves anything: the only
    // thing between it and the window's bottom is the column's own clearance.
    const room = 300;
    place(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: LAYERS_SEED_HEIGHT,
    });

    await dragRule(user, 'Resize Layers', DRAG_DELTA);

    // 300 down to the window's bottom, less the 86 the column stops short by,
    // less the rule's own thickness so all of it stays grabbable: 208. Taken
    // to the WINDOW it would have been 294, and the last 86px of the card would
    // have been drawn over the toolbar.
    expect(card('Layers').style.height).toBe(
      `${room - COLUMN_BOTTOM_INSET - RULE_THICKNESS}px`,
    );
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
    // it cannot give Layers another pixel. Layers stays automatic.
    expect(card('Layers').style.height).toBe('');
    expect(rule('Resize Layers').getAttribute('aria-valuenow')).toBe(
      String(LAYERS_SEED_HEIGHT),
    );
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe(
      String(LAYERS_SEED_HEIGHT),
    );
  });

  it('reports the shared range when a module appears below it', async () => {
    // A real palette exists in the document but does not open by itself.
    const { user } = await renderView({ tokens: true });
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(heightRuleNames()).toEqual(['Resize Layers']);

    const room = 762;
    place(regionFor('Resize Layers'), {
      top: window.innerHeight - room,
      height: LAYERS_SEED_HEIGHT,
    });
    act(() => window.dispatchEvent(new Event('resize')));

    // Nothing below but the column's own clearance.
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe(
      String(room - COLUMN_BOTTOM_INSET - RULE_THICKNESS),
    );

    // The Tokens module arrives under it. No window resize, no observer (this
    // file installs none here) so the reserve is the only thing that moved.
    act(() => useCanvasTokensStore.setState({ requested: true }));

    const sharedMax =
      LAYERS_SEED_HEIGHT + TOKENS_SEED_HEIGHT - MODULE_MIN_HEIGHT;
    expect(rule('Resize Layers').getAttribute('aria-valuemax')).toBe(
      String(sharedMax),
    );

    // And the drag lands where the rule says it does.
    await dragRule(user, 'Resize Layers', 400);
    expect(card('Layers').style.height).toBe(`${sharedMax}px`);
    expect(tokensBox().style.minHeight).toBe(`${MODULE_MIN_HEIGHT}px`);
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
    // the browser reports it, from a place that would put this very height out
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

    // Released, and the very next report is honoured, so the height is checked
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
});
