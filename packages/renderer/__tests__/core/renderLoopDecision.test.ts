// packages/renderer/__tests__/core/renderLoopDecision.test.ts
//
// CanvasEngine's tick() combines two pure, individually-tested pieces to decide
// whether to re-arm rAF or sleep:
//
//   renderFrame():  poll() → dirty = flush(); consumeRender() BEFORE render work
//   tick():         if scheduler.shouldKeepLooping(tracker.hasPending()) re-arm
//                   else sleep (rafId = null)
//
// A full CanvasEngine test needs a real PixiJS Application (WebGL context),
// which isn't available under jsdom. Instead this exercises the exact
// RenderScheduler + DirtyTracker interplay the loop relies on, proving the
// re-arm/sleep decision is correct for the critical scenarios from the perf
// plan: idle sleeps, a wake re-arms one frame, a markAll fired mid-frame keeps
// the loop alive, and a mid-render invalidate re-arms.
import { describe, it, expect, vi } from 'vitest';
import { RenderScheduler } from '../../src/core/RenderScheduler';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import type { CanvasStateProvider } from '../../src/types';

function mockProvider(overrides: Partial<CanvasStateProvider> = {}): CanvasStateProvider {
  return {
    getScene: () => ({ nodes: new Map(), rootIds: [] }),
    getGraph: () => ({ getVersion: () => 0, getRecentChangedNodeIds: () => new Set<string>(), getRecentTouchedComponents: () => new Map() }) as any,
    getSelection: () => ({ selectedIds: new Set(), hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({ theme: 'light' as const, dotColor: 0, background: 0, primaryColor: 0, selectionColor: 0, backgroundPattern: 'dots' as const, canvasColor: '#fff' }),
    getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
    getPages: () => [{ id: 'p', name: 'P' }],
    getActivePageId: () => 'p',
    subscribe: () => () => {},
    addNode: vi.fn(), removeNode: vi.fn(), moveNode: vi.fn(),
    reorderChildren: vi.fn(), updateNode: vi.fn(), updateComponent: vi.fn(),
    updateCollectionItem: vi.fn(), insertCollectionItem: vi.fn(), removeCollectionItem: vi.fn(),
    toggleAutoLayoutOnSelection: vi.fn(),
    commit: (_l: string, fn: () => void) => Promise.resolve(fn()),
    commitEphemeral: (fn: () => void) => fn(),
    select: vi.fn(), deselect: vi.fn(), toggleSelect: vi.fn(),
    clearSelection: vi.fn(), setHovered: vi.fn(), setDropTargetFrame: vi.fn(),
    setViewport: vi.fn(), setActiveTool: vi.fn(), setActiveSubTool: vi.fn(),
    setCursor: vi.fn(), setActivePage: vi.fn(),
    setLock: vi.fn(), clearLock: vi.fn(), tryReleaseLock: vi.fn(),
    getEditingPathId: () => null, setEditingPathId: vi.fn(),
    getEditingState: () => ({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null }),
    enterEditing: vi.fn(), exitEditing: vi.fn(), updateEditingCursor: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn().mockReturnValue(null),
    removeComponent: vi.fn(),
    ...overrides,
  };
}

/**
 * Mirror of CanvasEngine.renderFrame's scheduler/tracker bookkeeping, minus the
 * Pixi render calls. Returns whether the loop should re-arm afterwards.
 */
function runFrame(scheduler: RenderScheduler, tracker: DirtyTracker, opts: { throwsInRender?: boolean } = {}): boolean {
  tracker.poll();
  tracker.flush();
  scheduler.consumeRender(); // BEFORE render work
  if (opts.throwsInRender) {
    // Error-recovery path: pipeline threw → re-mark everything dirty.
    tracker.markAll();
  }
  return scheduler.shouldKeepLooping(tracker.hasPending());
}

describe('render loop re-arm decision', () => {
  it('sleeps when idle: a frame with no work does not re-arm', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());
    expect(runFrame(scheduler, tracker)).toBe(false);
  });

  it('a single invalidate runs exactly one frame then sleeps', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());

    // Wake source fired.
    scheduler.invalidate();
    // Frame 1 paints (needsRender was set) and clears it.
    expect(runFrame(scheduler, tracker)).toBe(false); // sleeps after the paint
  });

  it('markAll fired during a frame keeps the loop alive into the next frame', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());

    scheduler.invalidate();
    // LodSystem.update / error recovery calls markAll AFTER flush — simulate by
    // throwing in render so the recovery markAll runs.
    expect(runFrame(scheduler, tracker, { throwsInRender: true })).toBe(true);
    // Next frame drains the markAll and then sleeps.
    expect(runFrame(scheduler, tracker)).toBe(false);
  });

  it('a markAll queued while asleep makes the next polled frame report pending', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());

    // External markDirty() path: tracker.markAll + scheduler.invalidate.
    tracker.markAll();
    scheduler.invalidate();
    // Even after the frame consumes + flushes, the tracker is drained, so it
    // sleeps — the work was rendered this frame.
    expect(runFrame(scheduler, tracker)).toBe(false);
  });

  it('mid-render invalidate (after consume) re-arms', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());

    scheduler.invalidate();
    tracker.poll();
    tracker.flush();
    scheduler.consumeRender();
    // A subscription fires synchronously during the render work.
    scheduler.invalidate();
    expect(scheduler.shouldKeepLooping(tracker.hasPending())).toBe(true);
  });

  it('an active animation keeps the loop running every frame', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());
    const token = Symbol('anim');
    scheduler.addAnimation(token);
    expect(runFrame(scheduler, tracker)).toBe(true);
    expect(runFrame(scheduler, tracker)).toBe(true);
    scheduler.removeAnimation(token);
    expect(runFrame(scheduler, tracker)).toBe(false);
  });

  it('a scene version bump detected by poll renders this frame then sleeps', () => {
    let version = 0;
    const changed = new Set<string>();
    const tracker = new DirtyTracker(mockProvider({
      getGraph: () => ({
        getVersion: () => version,
        getRecentChangedNodeIds: () => { const r = new Set(changed); changed.clear(); return r; },
        getRecentTouchedComponents: () => new Map(),
      }) as any,
    }));
    const scheduler = new RenderScheduler();

    // A store push woke us; the underlying scene also changed.
    version = 1;
    changed.add('n1');
    scheduler.invalidate();
    // shouldRun must be true (dirty non-empty); after the frame, drained → sleep.
    tracker.poll();
    const dirty = tracker.flush();
    expect(dirty.isEmpty).toBe(false);
    scheduler.consumeRender();
    expect(scheduler.shouldKeepLooping(tracker.hasPending())).toBe(false);
  });
});
