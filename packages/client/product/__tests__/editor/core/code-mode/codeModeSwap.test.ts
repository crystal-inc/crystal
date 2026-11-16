import { expect, it, vi } from 'vitest';
import {
  CODE_CANVAS_TAB,
  CODE_PROJECT_TAB,
  codeModeTabs,
  createCodeModePresentation,
} from '@/features/editor/core/code-mode/codeModePresentation';

const bounds = {
  application: { x: 0, y: 0, width: 1200, height: 800 },
  preview: { x: 400, y: 60, width: 780, height: 720 },
};

function setup() {
  let advance = (_progress: number) => {};
  const cancel = vi.fn();
  const animate = vi.fn((update: (progress: number) => void) => {
    advance = update;
    return cancel;
  });
  const owner = createCodeModePresentation(animate, undefined, {
    ...createCodeModePresentation().capture(),
    mainScreen: 'app',
  });
  owner.setBounds(bounds);
  owner.setMode('code');
  return {
    owner,
    animate,
    cancel,
    advance: (progress: number) => advance(progress),
  };
}

it('moves both live openings together and publishes the same canvas geometry to its renderer', () => {
  const { owner, advance } = setup();
  const pip = owner.getRect();
  owner.swapScreens();
  expect(owner.getMainScreen()).toBe('canvas');
  expect(owner.getCanvasRect()).toEqual(pip);
  advance(0.5);
  const canvas = owner.getCanvasRect();
  expect(canvas.x).toBeGreaterThan(bounds.preview.x);
  expect(canvas.x).toBeLessThan(pip.x);
  expect(canvas.width).toBeGreaterThan(pip.width);
  expect(canvas.width).toBeLessThan(bounds.preview.width);
  expect(owner.getOpeningRect('app')).toEqual(canvas);
  expect(owner.getRect()).toBe(pip);
  advance(1);
  expect(owner.getCanvasRect()).toBe(bounds.preview);
  expect(owner.getOpeningRect('app')).toBe(pip);
  expect(owner.isSwitching()).toBe(false);
});

it('reverses a rapid second click from the current position, ignoring retired animation frames', () => {
  const { owner, advance, animate, cancel } = setup();
  const pip = owner.getRect();
  owner.swapScreens();
  advance(0.4);
  const halfway = owner.getCanvasRect();
  const retired = animate.mock.calls[0]![0];
  owner.swapScreens();
  expect(cancel).toHaveBeenCalledOnce();
  expect(owner.getCanvasRect()).toBe(halfway);
  retired(1);
  expect(owner.getCanvasRect()).toBe(halfway);
  advance(1);
  expect(owner.getCanvasRect()).toBe(pip);
  expect(owner.getMainScreen()).toBe('app');
});

it('restores from the current PiP position if the handle is clicked mid-slide', () => {
  const { owner, advance, animate, cancel } = setup();
  const pip = owner.getRect();
  owner.park('right');
  advance(0.4);
  const halfway = owner.getCanvasRect();
  expect(halfway.x).toBeGreaterThan(pip.x);
  expect(halfway.x).toBeLessThan(bounds.application.width);
  const retired = animate.mock.calls[0]![0];
  owner.revealPip();
  expect(cancel).toHaveBeenCalledOnce();
  retired(1);
  expect(owner.getCanvasRect()).toBe(halfway);
  advance(1);
  expect(owner.getCanvasRect()).toMatchObject({ x: 888, y: pip.y });
  expect(owner.getMainScreen()).toBe('app');
});

it.each(['resize', 'design', 'unmount'] as const)(
  'settles a swap on %s with no late geometry updates',
  (action) => {
    const { owner, advance, cancel } = setup();
    owner.swapScreens();
    advance(0.3);
    if (action === 'resize')
      owner.setBounds({
        ...bounds,
        preview: { ...bounds.preview, width: 600 },
      });
    if (action === 'design') owner.setMode('design');
    if (action === 'unmount') owner.finishTransition();
    const final = owner.getCanvasRect();
    expect(owner.isSwitching()).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    advance(0.8);
    expect(owner.getCanvasRect()).toBe(final);
  },
);

it.each([
  { width: 1000, height: 600 },
  { width: 600, height: 900 },
])(
  'covers the PiP without blank strips for a $width × $height rendered viewport',
  (viewport) => {
    const owner = createCodeModePresentation();
    owner.setBounds({
      application: { x: 0, y: 0, width: 1600, height: 1000 },
      preview: { x: 400, y: 60, ...viewport },
    });
    owner.setMode('code');
    owner.selectView(CODE_PROJECT_TAB);
    const opening = owner.getCanvasRect();
    const transform = owner.getCanvasTransform();
    expect(transform.offsetX).toBeLessThanOrEqual(0);
    expect(transform.offsetY).toBeLessThanOrEqual(0);
    expect(
      transform.offsetX + viewport.width * transform.scale,
    ).toBeGreaterThanOrEqual(opening.width);
    expect(
      transform.offsetY + viewport.height * transform.scale,
    ).toBeGreaterThanOrEqual(opening.height);
  },
);

it('selects a tucked project preview as the main screen', () => {
  const { owner, advance } = setup();
  owner.selectView(CODE_CANVAS_TAB);
  advance(1);
  owner.park('right');
  advance(1);
  expect(owner.getPipView()).toEqual(CODE_PROJECT_TAB);
  expect(owner.isScreenVisible('app')).toBe(false);

  owner.selectView(CODE_PROJECT_TAB);
  expect(owner.getMainView()).toEqual(CODE_PROJECT_TAB);
  expect(owner.isScreenVisible('app')).toBe(true);
  expect(owner.getPipView()).toEqual(CODE_CANVAS_TAB);
  expect(owner.getTuckedEdge()).toBe('right');
});

it('returns a closed canvas PiP to the Code tab strip and keeps it closed when selecting a tab', () => {
  const { owner } = setup();
  owner.closePip();
  expect(owner.getDockLayout().designTabs).toEqual([]);
  expect(owner.isOpeningHidden('canvas')).toBe(true);
  owner.selectView({ kind: 'design', id: null });
  expect(owner.isOpeningHidden('canvas')).toBe(false);
  expect(owner.isOpeningHidden('app')).toBe(true);
});

it('keeps the displaced and current PiP views as Code tabs', () => {
  const { owner } = setup();
  const project = { kind: 'browser', id: null } as const;
  const docs = { kind: 'browser', id: 'docs' } as const;
  const page = { kind: 'design', id: 'page-1' } as const;
  const tabs = [project, docs, page];
  owner.placeViewInPip(docs, tabs);
  expect(owner.getPipView()).toEqual(docs);
  owner.placeViewInPip(page, tabs);
  expect(owner.getPipView()).toEqual(page);
  expect(owner.getMainView()).toEqual(project);
  owner.closePip();
  expect(owner.getDockLayout().designTabs).toEqual(['page-1']);
});

it('uses the existing browser fallback when a restored Code tab has no history', () => {
  const { owner } = setup();
  const project = { kind: 'browser', id: null } as const;
  const canvas = { kind: 'design', id: null } as const;
  const browser = { kind: 'browser', id: 'docs' } as const;
  owner.restoreDockTabs(new Set(['docs']), new Set(), 'docs');
  owner.closeView(browser, [project, canvas, browser]);
  expect(owner.getMainView()).toEqual(project);
  expect(owner.getPipView()).toEqual(canvas);
});

it('returns to the most recently active browser when its tab is also in PiP', () => {
  const { owner } = setup();
  const docs = { kind: 'browser', id: 'docs' } as const;
  const preview = { kind: 'browser', id: 'preview' } as const;
  const tabs = [CODE_PROJECT_TAB, CODE_CANVAS_TAB, docs, preview];
  owner.selectView(docs);
  owner.selectView(preview);
  owner.placeViewInPip(docs, tabs);

  owner.closeView(preview, tabs);
  expect(owner.getMainView()).toEqual(docs);
});

it('keeps the surviving page selected when the base page in PiP is deleted', () => {
  const { owner } = setup();
  owner.setCanvasSource('first');
  owner.openCanvasTab('second');
  owner.placeViewInPip(CODE_CANVAS_TAB, [
    CODE_PROJECT_TAB,
    CODE_CANVAS_TAB,
    { kind: 'design', id: 'second' },
  ]);

  owner.syncCanvasTabs(new Set(['second']), 'second', []);
  expect(owner.getDockLayout().canvasSourceId).toBe('second');
  expect(owner.getDockLayout().designTabs).toEqual([]);
  expect(owner.getMainView()).toEqual(CODE_CANVAS_TAB);
  expect(owner.getPipView()).toEqual(CODE_PROJECT_TAB);
});

it('reconciles a removed base page when restoring a saved Code session', () => {
  const { owner } = setup();
  owner.setCanvasSource('first');
  owner.openCanvasTab('second');
  owner.placeViewInPip(CODE_CANVAS_TAB, [
    CODE_PROJECT_TAB,
    CODE_CANVAS_TAB,
    { kind: 'design', id: 'second' },
  ]);

  const restored = createCodeModePresentation(
    undefined,
    undefined,
    owner.capture(),
  );
  restored.restoreDockTabs(new Set(), new Set(['second']), null, 'second');
  restored.refreshMode();
  expect(restored.getDockLayout().canvasSourceId).toBe('second');
  expect(restored.getDockLayout().designTabs).toEqual([]);
  expect(restored.getMainView()).toEqual(CODE_CANVAS_TAB);
  expect(restored.getPipView()).toEqual(CODE_PROJECT_TAB);
});

it('keeps the project in place when closing its canvas PiP and protects the final canvas', () => {
  const { owner } = setup();
  const pageIds = new Set(['first', 'second']);
  const tabs = () => codeModeTabs(owner.getDockLayout(), [], pageIds);
  owner.setCanvasSource('first');
  const second = { kind: 'design', id: 'second' } as const;
  owner.openCanvasTab('second');
  expect(owner.getMainView()).toEqual(second);
  expect(owner.getPipView()).toEqual(CODE_PROJECT_TAB);
  owner.selectView(CODE_PROJECT_TAB);
  owner.placeViewInPip(second, tabs());

  owner.closeCanvasTab(second, tabs());
  expect(owner.getMainView()).toEqual(CODE_PROJECT_TAB);
  expect(owner.getPipView()).toEqual(CODE_CANVAS_TAB);
  owner.closeCanvasTab(CODE_CANVAS_TAB, tabs());
  expect(owner.getDockLayout().canvasSourceId).toBe('first');
  expect(owner.getDockLayout().designTabs).toEqual([]);
});

it('promotes the canvas already in PiP when closing the base canvas without changing the project', () => {
  const { owner } = setup();
  const pageIds = new Set(['first', 'second']);
  const tabs = () => codeModeTabs(owner.getDockLayout(), [], pageIds);
  owner.setCanvasSource('first');
  owner.openCanvasTab('second');
  owner.selectView(CODE_PROJECT_TAB);
  owner.placeViewInPip({ kind: 'design', id: 'second' }, tabs());
  owner.closeCanvasTab(CODE_CANVAS_TAB, tabs());

  expect(owner.getMainView()).toEqual(CODE_PROJECT_TAB);
  expect(owner.getPipView()).toEqual(CODE_CANVAS_TAB);
  expect(owner.getDockLayout().canvasSourceId).toBe('second');
  expect(owner.getDockLayout().designTabs).toEqual([]);
});

it('promotes a canvas from PiP when its page is opened again', () => {
  const { owner } = setup();
  const page = { kind: 'design', id: 'second' } as const;
  owner.setCanvasSource('first');
  owner.placeViewInPip(page, [CODE_PROJECT_TAB, CODE_CANVAS_TAB, page]);
  expect(owner.getPipView()).toEqual(page);

  owner.openCanvasTab('second');
  expect(owner.getMainView()).toEqual(page);
  expect(owner.getPipView()).toEqual(CODE_PROJECT_TAB);
});

it('follows an external canvas page change without replacing the main project preview', () => {
  const { owner } = setup();
  owner.setCanvasSource('first');
  const second = { kind: 'design', id: 'second' } as const;
  owner.followCanvasPage('second');
  expect(owner.getMainView()).toEqual(CODE_PROJECT_TAB);
  expect(owner.getPipView()).toEqual(second);
  owner.openCanvasTab('first');
  expect(owner.getMainView()).toEqual(CODE_CANVAS_TAB);
  expect(owner.getPipView()).toEqual(CODE_PROJECT_TAB);
});
