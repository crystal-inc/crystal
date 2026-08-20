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
import { useState } from 'react';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import {
  WorkSpaceContext,
  useWorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { renderWithDoc } from '../../../_test-utils';

/** Tasks seeds at its ceiling, so a 40px drag down lands here. */
const TASKS_SEED_HEIGHT = 160;
const DRAG_DELTA = 40;

function SidebarHarness() {
  const [open, setOpen] = useState(false);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
  });

  return (
    <WorkSpaceContext value={value}>
      <SidebarHomeView />
    </WorkSpaceContext>
  );
}

/** The view over a page holding a layer, so the Layers module is on screen. */
function renderView() {
  return renderWithDoc(<SidebarHarness />, {
    setup: (doc) => {
      const page = doc.getPages()[0];
      attachSceneGraph(page!.sceneGraph);
      page!.sceneGraph.addNode({ ...createTestNode('rect'), name: 'Rect A' });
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

/** Every workspace's pinned module heights, as the reader's browser holds them. */
function storedHeights(): Record<string, Record<string, number>> {
  return editorStorage.get(EDITOR_STORAGE_KEYS.canvasModuleHeights, {});
}

async function addTask(
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'New task' }));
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

/** Put `element` where a browser would have laid it out. */
function place(
  element: Element,
  { top = 0, height }: { top?: number; height: number },
): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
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
  window.localStorage.clear();
  observed.length = 0;
  Reflect.deleteProperty(globalThis, 'ResizeObserver');
  vi.restoreAllMocks();
});

describe('SidebarHomeView — module heights', () => {
  it('sizes every module itself until a rule is dragged', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView();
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


  it('names each rule after the module it resizes', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView();
    await addTask(user);

    // Three rules in one column, and no two of them the same control.
    expect(
      screen.getAllByRole('separator').map((handle) => handle.ariaLabel),
    ).toEqual(['Resize Tasks', 'Resize Layers', 'Resize Tokens']);
  });

  it('pins a module to the height it was dragged to, and remembers it', async () => {
    const { user, doc } = await renderView();
    await addTask(user);

    expect(rule('Resize Tasks').getAttribute('aria-valuenow')).toBe(
      String(TASKS_SEED_HEIGHT),
    );

    await dragRule(user, 'Resize Tasks', DRAG_DELTA);

    const pinned = TASKS_SEED_HEIGHT + DRAG_DELTA;
    // The card now carries the height, and no longer its ceiling — a ceiling
    // left behind would win over a taller height the reader dragged to.
    expect(card('Tasks').style.height).toBe(`${pinned}px`);
    expect(card('Tasks').style.maxHeight).toBe('');
    expect(rule('Resize Tasks').getAttribute('aria-valuenow')).toBe(
      String(pinned),
    );

    // Pinning is per module: Layers was not touched and goes on sizing itself.
    expect(card('Layers').style.height).toBe('');

    // The write is debounced, so it lands shortly after the gesture, under this
    // workspace's own slot.
    await waitFor(() =>
      expect(storedHeights()).toEqual({ [doc.id]: { tasks: pinned } }),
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
    const { user, doc } = await renderView();
    await addTask(user);

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);

    // Tokens seeds at its own ceiling of 320, so the same pull lands elsewhere.
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({ tokens: 320 + DRAG_DELTA }),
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
    const { user } = await renderView();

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
      String(320 + DRAG_DELTA),
    );
  });

  it('leaves the give-way order alone while nothing is pinned', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView();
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
    const { user } = await renderView();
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
   * A pinned module paints past the column's bottom, so the only thing keeping
   * its rule on screen is a limit measured against the window. A constant
   * cannot be that limit: where a module's top edge sits depends on the
   * document above it and the window around it.
   */
  it('stops a drag where the rule would leave the window', async () => {
    const { user } = await renderView();
    await addTask(user);

    // The module's own top edge, put near the bottom of the window — which is
    // where a full column puts the last module.
    const room = 162;
    place(regionFor('Resize Tasks'), {
      top: window.innerHeight - room,
      height: TASKS_SEED_HEIGHT,
    });

    await dragRule(user, 'Resize Tasks', DRAG_DELTA);

    // The room under that edge, less the rule's own thickness so all of it
    // stays on screen. The declared ceiling (480) never came into it.
    expect(card('Tasks').style.height).toBe(`${room - RULE_THICKNESS}px`);
  });

  it('brings a stored height back within reach of a smaller window', async () => {
    const { user, doc } = await renderView();
    await addTask(user);
    await dragRule(user, 'Resize Tasks', DRAG_DELTA);

    const pinned = TASKS_SEED_HEIGHT + DRAG_DELTA;
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({ tasks: pinned }),
    );

    cleanup();
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });

    // The same workspace, arrived at again — and then the window shrinks under
    // it until there is less room below the module than it was left at.
    const reopened = await renderWithDoc(<SidebarHarness />, {
      workspaceId: doc.id,
      setup: (reopenedDoc) => {
        const page = reopenedDoc.getPages()[0];
        attachSceneGraph(page!.sceneGraph);
        page!.sceneGraph.addNode({ ...createTestNode('rect'), name: 'Rect A' });
      },
    });
    await addTask(reopened.user);

    expect(card('Tasks').style.height).toBe(`${pinned}px`);

    const room = 100;
    place(regionFor('Resize Tasks'), {
      top: window.innerHeight - room,
      height: pinned,
    });
    act(() => window.dispatchEvent(new Event('resize')));

    // Corrected without a gesture — a rule below the window is the one state
    // the reader has no way out of, since the rule is the way out.
    expect(card('Tasks').style.height).toBe(`${room - RULE_THICKNESS}px`);
  });

  /**
   * The rule the reader SEES is the hairline, and it has to sit in the gap
   * between two cards rather than on either one's border. The strip they GRAB
   * is centred on that hairline.
   *
   * jsdom cannot say where any of this lands on screen; what it can say is the
   * arithmetic that puts it there, which is what these two cases hold. Whether
   * it looks centred is for a human to confirm.
   */
  it('draws a rule between two cards at the centre of their gap', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView();
    await addTask(user);

    const strip = stripOf('Resize Tasks');
    expect(strip.style.height).toBe(`${RULE_THICKNESS}px`);

    // Measured DOWN from the card's bottom edge, which is where the gap starts:
    // a CSS `bottom` of -6px puts the strip's own bottom 6px below it.
    const stripBottom = -Number.parseFloat(strip.style.bottom);
    const stripTop = stripBottom - RULE_THICKNESS;

    // The hairline is drawn across the strip's middle, and that middle is the
    // gap's middle — so the rule sits between the two cards, on neither.
    expect(line('Resize Tasks').style.top).toBe('calc(50% - 0.25px)');
    expect(stripBottom - RULE_THICKNESS / 2).toBe(COLUMN_GAP / 2);

    // And the strip is centred on the hairline, so what is grabbed is what is
    // seen. With a gap and a strip of the same size it fills the gap exactly:
    // flush against both cards, over neither.
    expect(stripTop).toBe(0);
    expect(stripBottom).toBe(COLUMN_GAP);
  });

  it('draws the last module’s rule on its own bottom edge', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView();

    // No gap under the last module to centre in — the canvas is not a card —
    // so the rule IS the edge, drawn where the handle sits rather than across
    // its middle.
    expect(stripOf('Resize Tokens').style.bottom).toBe('0px');
    expect(line('Resize Tokens').style.top).toBe('');
    expect(line('Resize Tokens').className).toContain('bottom-0');

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);

    // Pinned, the card paints past a region the column has squeezed, so the
    // rule is measured from the top instead — still the card's bottom edge.
    const pinned = 320 + DRAG_DELTA;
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
    await waitFor(() =>
      expect(storedHeights()[first.doc.id]).toEqual({ tasks: pinned }),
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
    expect(storedHeights()[first.doc.id]).toEqual({ tasks: pinned });
  });

  it('re-opens a workspace on the height it was left at', async () => {
    const { user, doc } = await renderView();
    await addTask(user);
    await dragRule(user, 'Resize Tasks', DRAG_DELTA);

    const pinned = TASKS_SEED_HEIGHT + DRAG_DELTA;
    await waitFor(() =>
      expect(storedHeights()[doc.id]).toEqual({ tasks: pinned }),
    );

    cleanup();
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });

    const reopened = await renderWithDoc(<SidebarHarness />, {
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
  });
});
