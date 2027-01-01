import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  settlePageChoice,
  showPage,
} from '@/features/editor/core/operations/pages/showPage';
import { createActivePageStore } from '@/features/editor/core/stores/activePage';
import { createRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';

const exists = (): boolean => true;

function canvas() {
  const page = createActivePageStore();
  const rendererStatus = createRendererStatusStore();
  page.getState().setActivePageId('first');
  return {
    state: { page, rendererStatus },
    active: () => page.getState().activePageId,
    opening: () => rendererStatus.getState().openingPageId,
  };
}

describe('showPage', () => {
  let frames: FrameRequestCallback[] = [];
  /** One frame as a browser runs it: the callbacks, the paint, then the tasks behind it. */
  function paint(onPaint: () => void = () => {}) {
    for (const frame of frames.splice(0)) frame(performance.now());
    onPaint();
    vi.runAllTimers();
  }

  beforeEach(() => {
    frames = [];
    vi.useFakeTimers();
    vi.stubGlobal(
      'document',
      Object.assign(new EventTarget(), { hidden: false }),
    );
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) =>
      frames.push(frame),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('marks the page at once and binds it only after the next paint', () => {
    const { state, active, opening } = canvas();
    const onShown = vi.fn(() => expect(active()).toBe('second'));
    showPage(state, 'second', { exists, onShown });
    expect(opening()).toBe('second');

    const painted = vi.fn(() => expect(active()).toBe('first'));
    paint(painted);
    expect(painted).toHaveBeenCalledOnce();
    expect(active()).toBe('second');
    expect(onShown).toHaveBeenCalledOnce();
    // The canvas still owes the page's first frame.
    expect(opening()).toBe('second');
  });

  it('follows the newest choice', () => {
    const { state, active, opening } = canvas();
    const skipped = vi.fn();
    const bound: (string | null)[] = [];
    state.page.subscribe((next) => bound.push(next.activePageId));
    showPage(state, 'second', { exists, onShown: skipped });
    showPage(state, 'third', { exists });
    paint();
    expect(active()).toBe('third');
    expect(opening()).toBe('third');
    expect(bound).toEqual(['third']);
    expect(skipped).not.toHaveBeenCalled();
  });

  it('stays on the page shown when the reader returns to it before the change', () => {
    const { state, active, opening } = canvas();
    const onShown = vi.fn();
    showPage(state, 'second', { exists });
    showPage(state, 'first', { exists, onShown });
    expect(onShown).toHaveBeenCalledOnce();
    expect(opening()).toBeNull();
    paint();
    expect(active()).toBe('first');
  });

  it.each([
    'keydown',
    'pointerdown',
    'pointerup',
    'click',
    'copy',
    'cut',
    'paste',
    'drop',
  ])('binds the page chosen before a %s reaches it', (type) => {
    const { state, active, opening } = canvas();
    const onShown = vi.fn();
    showPage(state, 'second', { exists, onShown });
    document.dispatchEvent(new Event(type));
    expect(active()).toBe('second');
    expect(onShown).toHaveBeenCalledOnce();
    expect(opening()).toBe('second');

    // Nothing of that choice is left for its paint, nor for a later command.
    state.page.getState().setActivePageId('other');
    paint();
    document.dispatchEvent(new Event(type));
    expect(active()).toBe('other');
    expect(onShown).toHaveBeenCalledOnce();
  });

  it('goes on waiting for its paint while the reader scrolls', () => {
    const { state, active } = canvas();
    showPage(state, 'second', { exists });
    document.dispatchEvent(new Event('wheel'));
    expect(active()).toBe('first');
    paint();
    expect(active()).toBe('second');
  });

  it('binds the newest choice for code that acts on the page shown', () => {
    const { state, active } = canvas();
    showPage(state, 'second', { exists });
    showPage(state, 'third', { exists });
    settlePageChoice();
    expect(active()).toBe('third');
  });

  it('goes on loading a page that is chosen again, as a double-click does', () => {
    const { state, active, opening } = canvas();
    showPage(state, 'second', { exists });
    paint();
    showPage(state, 'second', { exists });
    expect(active()).toBe('second');
    expect(opening()).toBe('second');
  });

  it('shows the page on a canvas that remounts before the change', () => {
    const { state, active, opening } = canvas();
    showPage(state, 'second', { exists });
    state.rendererStatus.getState().setRendererStatus({ kind: 'pending' });
    expect(opening()).toBeNull();
    paint();
    expect(active()).toBe('second');
  });

  it.each([
    [
      'another page took its place',
      (page: ReturnType<typeof canvas>['state']['page']) =>
        page.getState().setActivePageId('other'),
      'other',
      exists,
    ],
    ['the page is gone', () => {}, 'first', (): boolean => false],
  ] as const)(
    'leaves no loading state when %s',
    (_, change, shown, stillExists) => {
      const { state, active, opening } = canvas();
      const onShown = vi.fn();
      showPage(state, 'second', { exists: stillExists, onShown });
      change(state.page);
      paint();
      expect(active()).toBe(shown);
      expect(opening()).toBeNull();
      expect(onShown).not.toHaveBeenCalled();
    },
  );

  it('ends the loading state with the frame of the page it waits for', () => {
    const { state, opening } = canvas();
    showPage(state, 'second', { exists });
    state.rendererStatus.getState().markFirstFramePainted('first');
    expect(opening()).toBe('second');
    state.rendererStatus.getState().markFirstFramePainted('second');
    expect(opening()).toBeNull();
  });
});
