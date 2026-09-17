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
import type { WorkspaceDoc } from '@repo/workspace';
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
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet, setTestToken } from '../../../_tokenTestUtils';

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
  return renderWithDoc(<SidebarHarness />, {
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

describe('SidebarHomeView — module heights', () => {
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

  /**
   * A rule that advertises one range and enforces another is describing a
   * control the reader does not have — and to a reader on a screen reader, the
   * advertised one is the only one there is.
   */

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

  /**
   * The rule the reader SEES is the hairline, and it has to sit in the gap
   * between two cards rather than on either one's border. The strip they GRAB
   * is centred on that hairline.
   *
   * jsdom cannot say where any of this lands on screen; what it can say is the
   * arithmetic that puts it there, which is what these two cases hold. Whether
   * it looks centred is for a human to confirm.
   */

  it('draws the last module’s rule on its own bottom edge', async () => {
    useCanvasTokensStore.setState({ requested: true });
    const { user } = await renderView({ tokens: true });

    // No gap under the last module to centre in — the canvas is not a card —
    // so the rule IS the edge, drawn where the handle sits rather than across
    // its middle.
    expect(stripOf('Resize Tokens').style.bottom).toBe('0px');
    expect(line('Resize Tokens').style.top).toBe('');
    expect(line('Resize Tokens').className).toContain('bottom-0');

    await dragRule(user, 'Resize Tokens', DRAG_DELTA);

    // Pinned, the card paints past a region the column has squeezed, so the
    // rule is measured from the top instead — still the card's bottom edge.
    const pinned = TOKENS_SEED_HEIGHT + DRAG_DELTA;
    expect(stripOf('Resize Tokens').style.top).toBe(
      `${pinned - RULE_THICKNESS}px`,
    );
    expect(stripOf('Resize Tokens').style.bottom).toBe('');
  });
});
