import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentCanvasActivity,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import { createAgentCanvasActivityStore } from '@/features/agent/application/agentCanvasActivity';
import {
  mountAgentCanvasPresentation,
  type AgentCanvasPresentationSource,
} from '@/features/agent/ui/agentCanvasPresentation';
import type { CanvasQuad } from '@/features/agent/ui/agentCanvasGeometry';
import type { WorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

const receipt = {
  generation: 1,
  serverSequence: 1,
  stateHash: `sha256:${'a'.repeat(64)}`,
};
const box = (width: number): CanvasQuad => [
  { x: 10, y: 20 },
  { x: 10 + width, y: 20 },
  { x: 10 + width, y: 120 },
  { x: 10, y: 120 },
];
const cleanups: (() => void)[] = [];
function fixture(
  reduced = false,
  documentVisibility: 'browser' | 'native-window' = 'browser',
) {
  vi.stubGlobal('matchMedia', () => ({
    matches: reduced,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const store = createAgentCanvasActivityStore();
  store.ready('s1');
  const geometry = new Map<string, CanvasQuad>([['frame', box(100)]]);
  const root = document.createElement('div');
  document.body.append(root);
  let canonical: ((event: WorkspaceCanonicalActivity) => void) | undefined;
  let changed: (() => void) | undefined;
  const source: AgentCanvasPresentationSource = {
    documentVisibility,
    store,
    getGeometry: (id) => geometry.get(id) ?? null,
    captureGeometry: () => {
      const snapshot = new Map(geometry);
      return (id) => snapshot.get(id) ?? null;
    },
    getRootIds: () => ['frame'],
    getFrameIds: (ids) =>
      ids.filter((id) => id === 'frame' && geometry.has(id)),
    getPageId: () => 'p1',
    getViewport: () => ({ x: 5, y: 6, scale: 2 }),
    subscribeGeometry: (l) => {
      changed = l;
      return () => {
        changed = undefined;
      };
    },
    subscribeViewport: () => () => {},
    subscribeCanonical: (l) => {
      canonical = l;
      return () => {
        canonical = undefined;
      };
    },
  };
  let paint: readonly {
    nodeId: string;
    clip: number;
    opacity: number;
  }[] = [];
  const sectionIds = new Set<string>();
  source.captureChanges = () => {
    const previous = new Set(geometry.keys());
    const emitted = new Set<string>();
    return (ids) => {
      const fresh = ids.filter((id) => !previous.has(id) && !emitted.has(id));
      fresh.forEach((id) => emitted.add(id));
      return {
        frames: fresh
          .filter((id) => sectionIds.has(id))
          .map((nodeId) => ({
            nodeId,
            ancestorIds: ['frame'],
            fromHeight: 0,
            toHeight: 100,
          })),
        inserted: fresh
          .filter((id) => !sectionIds.has(id))
          .map((nodeId) => ({
            nodeId,
            ancestorIds: source.getAncestorIds?.(nodeId) ?? [],
          })),
      };
    };
  };
  source.getAncestorIds = (id) =>
    id === 'child' ? ['section', 'frame'] : id === 'section' ? ['frame'] : [];
  source.setReveals = (value) => {
    paint = value;
  };
  const dispose = mountAgentCanvasPresentation(root, source);
  cleanups.push(() => {
    dispose();
    store.dispose();
    root.remove();
  });
  let seq = 0;
  const emit = (payload: AgentSessionEventPayload) =>
    store.receive(
      's1',
      {
        seq: ++seq,
        turnId: 't1',
        payload,
        sessionPath: [],
        createdAt: '2026-10-14T00:00:00Z',
      },
      'live',
    );
  const activity = (
    phase: AgentCanvasActivity['phase'],
    operation: AgentCanvasActivity['operation'] = 'edit',
    removed = false,
  ): AgentCanvasActivity => ({
    kind: 'canvas.activity',
    activityId: `call-${seq}`,
    phase,
    operation,
    pageId: 'p1',
    nodeIds: ['frame'],
    ...(phase === 'committed'
      ? { receipt, removedIds: removed ? ['frame'] : [], createdIds: [] }
      : {}),
  });
  const before = () =>
    canonical?.({
      phase: 'before',
      ...receipt,
      author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
      nodeIds: [],
      delivery: 'live',
    });
  const applied = () => store.applied(receipt);
  const outline = () => root.querySelector('g[data-agent-effect] > polygon');
  return {
    store,
    root,
    sectionIds,
    revealPaint: () => paint,
    geometry,
    source,
    emit,
    activity,
    before,
    applied,
    outline,
    changed: () => changed?.(),
    dispose,
    canonical: (event: WorkspaceCanonicalActivity) => canonical?.(event),
  };
}
beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
    ],
  });
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('live canvas chrome', () => {
  it('keeps persistent outlines of staggered new root frames hidden until their block appears', () => {
    const f = fixture();
    const ids = ['first-root', 'second-root', 'third-root'];
    f.geometry.clear();
    f.source.getRootIds = () => ids;
    f.source.getFrameIds = (target) => target.filter((id) => ids.includes(id));
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.before();
    for (const id of ids) f.geometry.set(id, box(100));
    f.canonical({
      phase: 'applied',
      ...receipt,
      author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
      nodeIds: ids,
      delivery: 'live',
    });
    f.applied();
    f.emit({ ...f.activity('committed'), nodeIds: ids, createdIds: ids });
    const outline = () =>
      f.root.querySelector<SVGPolygonElement>(
        '[data-agent-working-frame="second-root"]',
      )!;
    expect(outline().style.visibility).toBe('hidden');
    const position = outline().getAttribute('points');
    vi.advanceTimersByTime(2100);
    expect(outline().style.visibility).toBe('visible');
    expect(outline().getAttribute('points')).toBe(position);
  });

  it('animates a visible native window even when WebKit reports a hidden document', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      const f = fixture(false, 'native-window');
      f.emit({ kind: 'turn.started', ordinal: 1 });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(f.root.hidden).toBe(false);
      expect(
        f.root.querySelector<HTMLElement>('[data-agent-loader]')?.hidden,
      ).toBe(false);
      f.before();
      f.geometry.set('frame', box(200));
      f.applied();
      f.emit(f.activity('committed'));
      const initial = f.outline()?.getAttribute('points');
      vi.advanceTimersByTime(300);
      expect(f.outline()?.getAttribute('points')).not.toBe(initial);
      vi.advanceTimersByTime(1000);
      expect(f.outline()).toBeNull();
      const browser = fixture();
      browser.emit({ kind: 'turn.started', ordinal: 1 });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(browser.root.hidden).toBe(true);
      expect(
        browser.root.querySelector<HTMLElement>('[data-agent-loader]')?.hidden,
      ).toBe(true);
    } finally {
      hidden.mockRestore();
    }
  });

  it('keeps the tiny loader above the highest frame between tools and clears it on stop', () => {
    const f = fixture();
    const loader = f.root.querySelector<HTMLElement>('[data-agent-loader]')!;
    expect(loader.hidden).toBe(true);
    f.emit({ kind: 'turn.started', ordinal: 1 });
    expect(loader.hidden).toBe(false);
    expect(loader.children).toHaveLength(9);
    expect(loader.style.left).toBe('214px');
    expect(loader.style.top).toBe('27px');
    f.emit(f.activity('started', 'read'));
    expect(f.outline()).not.toBeNull();
    f.emit({
      kind: 'tool.completed',
      toolCallId: 'call-1',
      name: 'read',
      subject: null,
      count: 0,
      changedIds: [],
      lint: null,
    });
    expect(loader.hidden).toBe(false);
    f.emit({ kind: 'turn.cancelled' });
    expect(loader.hidden).toBe(true);
    vi.advanceTimersByTime(200);
    expect(f.outline()).toBeNull();
  });
  it('keeps loading visible until a successful short MCP-style read finishes its scan', () => {
    const f = fixture();
    f.emit({ kind: 'turn.started', ordinal: 1 });
    const activity = {
      ...f.activity('started', 'read'),
      activityId: 'quick-read',
    };
    f.emit(activity);
    f.emit({ ...activity, phase: 'completed' });
    f.emit({ kind: 'turn.completed' });
    expect(
      f.root.querySelector<HTMLElement>('[data-agent-loader]')?.hidden,
    ).toBe(false);
    vi.advanceTimersByTime(304);
    expect(f.outline()).not.toBeNull();
    vi.advanceTimersByTime(800);
    expect(f.outline()).toBeNull();
    expect(
      f.root.querySelector<HTMLElement>('[data-agent-loader]')?.hidden,
    ).toBe(true);
  });

  it('keeps the loader visible when the assigned frame is clipped by the viewport edge', () => {
    const f = fixture();
    vi.spyOn(f.root, 'clientWidth', 'get').mockReturnValue(200);
    vi.spyOn(f.root, 'clientHeight', 'get').mockReturnValue(160);
    f.geometry.set('frame', [
      { x: 10, y: -80 },
      { x: 110, y: -80 },
      { x: 110, y: 20 },
      { x: 10, y: 20 },
    ]);
    f.emit({ kind: 'turn.started', ordinal: 1 });
    const loader = f.root.querySelector<HTMLElement>('[data-agent-loader]')!;
    expect(loader.hidden).toBe(false);
    expect(loader.style.left).toBe('181px');
    expect(loader.style.top).toBe('8px');
  });

  it('presents distinct read and look motions without labels', () => {
    const f = fixture();
    f.emit(f.activity('started', 'read'));
    const read = f.root.querySelector<SVGGElement>('.agent-canvas-motion')!;
    expect(read.dataset.operation).toBe('read');
    expect(read.style.animationDuration).toBe('1050ms');
    f.emit(f.activity('started', 'look'));
    const look = [
      ...f.root.querySelectorAll<SVGGElement>('.agent-canvas-motion'),
    ].at(-1)!;
    expect(look.dataset.operation).toBe('look');
    expect(look.style.animationDuration).toBe('1400ms');
    expect(f.root.textContent).toBe('');
  });
  it('interpolates only the outline after the actual element has already resized', () => {
    const f = fixture();
    f.before();
    f.geometry.set('frame', box(200));
    f.changed();
    f.emit(f.activity('committed'));
    expect(f.outline()).toBeNull();
    f.applied();
    expect(f.outline()?.getAttribute('points')).toBe(
      '10,20 110,20 110,120 10,120',
    );
    vi.advanceTimersByTime(304);
    const halfway = f.outline()?.getAttribute('points');
    expect(halfway).not.toBe('10,20 110,20 110,120 10,120');
    expect(halfway).not.toBe('10,20 210,20 210,120 10,120');
    expect(f.geometry.get('frame')).toEqual(box(200));
    vi.advanceTimersByTime(304);
    expect(f.outline()?.getAttribute('points')).toBe(
      '10,20 210,20 210,120 10,120',
    );
    vi.advanceTimersByTime(600);
    expect(f.outline()).toBeNull();
  });
  it('shrinks the old outline after deletion, without resurrecting the element', () => {
    const f = fixture();
    f.before();
    f.geometry.delete('frame');
    f.changed();
    f.applied();
    f.emit(f.activity('committed', 'edit', true));
    const original = f.outline()?.getAttribute('points');
    expect(original).toBe('10,20 110,20 110,120 10,120');
    vi.advanceTimersByTime(160);
    expect(f.outline()?.getAttribute('points')).not.toBe(original);
    expect(f.geometry.has('frame')).toBe(false);
    vi.advanceTimersByTime(180);
    expect(f.outline()).toBeNull();
  });
  it('animates a size resolved after the canonical row without moving the content', () => {
    const f = fixture();
    f.before();
    f.applied();
    f.emit(f.activity('committed'));
    const previous = f.outline()?.getAttribute('points');
    f.geometry.set('frame', box(200));
    f.changed();
    expect(f.outline()?.getAttribute('points')).toBe(previous);
    vi.advanceTimersByTime(304);
    expect(f.outline()?.getAttribute('points')).not.toBe(previous);
    expect(f.geometry.get('frame')).toEqual(box(200));
    vi.advanceTimersByTime(304);
    expect(f.outline()?.getAttribute('points')).toBe(
      '10,20 210,20 210,120 10,120',
    );
  });
  it('replaces a completed working preview with one exact commit outline when the journal wins the race', () => {
    const f = fixture();
    f.emit({ kind: 'turn.started', ordinal: 1 });
    const activity = { ...f.activity('started'), activityId: 'one-edit' };
    f.emit(activity);
    f.emit({ ...activity, phase: 'completed' });
    f.before();
    f.geometry.set('frame', box(200));
    f.changed();
    f.applied();
    f.emit({
      ...activity,
      phase: 'committed',
      receipt,
      createdIds: [],
      removedIds: [],
    });
    expect(
      f.root.querySelectorAll('g[data-agent-effect="edit"] > polygon'),
    ).toHaveLength(1);
    expect(f.outline()?.getAttribute('points')).toBe(
      '10,20 110,20 110,120 10,120',
    );
    vi.advanceTimersByTime(608);
    expect(f.outline()?.getAttribute('points')).toBe(
      '10,20 210,20 210,120 10,120',
    );
  });

  it('still shows running feedback on an empty canvas and after deleting the hinted frame', () => {
    const f = fixture();
    f.geometry.clear();
    f.emit({ kind: 'turn.started', ordinal: 1 });
    expect(
      f.root.querySelector<HTMLElement>('[data-agent-loader]')?.hidden,
    ).toBe(false);
  });

  it('captures a late-addressed edit target beyond 5000 nodes when document apply beats tool events', () => {
    const f = fixture();
    f.geometry.clear();
    for (let i = 0; i < 5000; i++) f.geometry.set(`n${i}`, box(100));
    f.geometry.set('frame', box(100));
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.before();
    f.geometry.delete('frame');
    f.changed();
    f.applied();
    f.emit(f.activity('committed', 'edit', true));
    const outlines = [
      ...f.root.querySelectorAll('g[data-agent-effect] > polygon'),
    ];
    expect(outlines.at(-1)?.getAttribute('points')).toBe(
      '10,20 110,20 110,120 10,120',
    );
    vi.advanceTimersByTime(340);
    expect(f.outline()).toBeNull();
  });
  it('retires an already animating old receipt when a newer user row arrives', () => {
    const f = fixture();
    f.before();
    f.geometry.set('frame', box(200));
    f.applied();
    f.emit(f.activity('committed'));
    expect(f.outline()).not.toBeNull();
    f.canonical({
      phase: 'before',
      generation: 1,
      serverSequence: 2,
      stateHash: `sha256:${'b'.repeat(64)}`,
      nodeIds: [],
      delivery: 'live',
    });
    f.geometry.set('frame', box(300));
    f.changed();
    vi.advanceTimersByTime(700);
    expect(f.outline()).toBeNull();
    expect(f.geometry.get('frame')).toEqual(box(300));
  });

  it('never paints a same-id element on a different page from the qualified applied targets', () => {
    const f = fixture();
    f.store.applied({
      ...receipt,
      nodeIds: ['frame'],
      targets: [{ pageId: 'p2', nodeId: 'frame' }],
    });
    f.emit(f.activity('committed'));
    expect(f.outline()).toBeNull();
  });
  it('keeps the frame loader active across tool boundaries and after a nested item disappears', () => {
    const f = fixture();
    f.store.notePending('s1', 't1', ['frame'], 'p1');
    f.emit({ kind: 'turn.started', ordinal: 1 });
    const loader = f.root.querySelector<HTMLElement>('[data-agent-loader]')!;
    expect(loader.hidden).toBe(false);
    expect(loader.style.left).toBe('214px');
    f.emit({ ...f.activity('started'), nodeIds: ['already-deleted-child'] });
    f.emit({ ...f.activity('completed'), nodeIds: ['already-deleted-child'] });
    expect(loader.hidden).toBe(false);
    expect(loader.style.left).toBe('214px');
    f.emit({ kind: 'turn.completed' });
    expect(loader.hidden).toBe(true);
  });

  it('clears view-owned geometry on page switch without stopping the shared agent run', () => {
    const f = fixture();
    f.store.notePending('s1', 't1', ['frame'], 'p1');
    f.before();
    f.geometry.set('frame', box(200));
    f.applied();
    f.emit(f.activity('committed'));
    expect(f.outline()).not.toBeNull();
    f.source.getPageId = () => 'p2';
    f.geometry.set('frame', box(300));
    f.changed();
    vi.advanceTimersByTime(700);
    expect(f.outline()).toBeNull();
    expect(f.store.getSnapshot().runs).toHaveLength(1);
    expect(
      f.root.querySelector<HTMLElement>('[data-agent-loader]')?.hidden,
    ).toBe(true);
  });

  it('uses static feedback with reduced motion and disposes DOM and subscriptions', () => {
    const f = fixture(true);
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.emit(f.activity('started', 'look'));
    expect(f.root.classList.contains('agent-canvas-reduced')).toBe(true);
    expect(f.root.querySelector('.agent-canvas-motion')).toBeNull();
    f.dispose();
    f.dispose();
    f.emit(f.activity('started', 'read'));
    f.changed();
    vi.advanceTimersByTime(2000);
    expect(f.root.childElementCount).toBe(0);
  });
  it('delivers a shared applied edit to both canvas views before consumption', () => {
    const f = fixture();
    const other = document.createElement('div');
    document.body.append(other);
    const off = mountAgentCanvasPresentation(other, {
      ...f.source,
      subscribeCanonical: () => () => {},
      subscribeGeometry: () => () => {},
    });
    cleanups.push(() => {
      off();
      other.remove();
    });
    f.applied();
    f.emit(f.activity('committed'));
    expect(f.outline()).not.toBeNull();
    expect(
      other.querySelector('g[data-agent-effect] > polygon'),
    ).not.toBeNull();
    expect(f.store.getSnapshot().activities).toEqual([]);
  });
});

it('holds only UI scans and child outlines until section reveal finishes; canonical geometry is immediate', () => {
  const f = fixture();
  f.sectionIds.add('section');
  f.before();
  f.geometry.set('section', box(100));
  f.geometry.set('child', box(30));
  f.canonical({
    ...receipt,
    phase: 'applied',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
    nodeIds: ['section', 'child'],
    delivery: 'live',
  });
  f.applied();
  f.emit({
    ...f.activity('committed'),
    nodeIds: ['section', 'child'],
    createdIds: ['section', 'child'],
  });
  f.emit({ ...f.activity('started', 'look'), nodeIds: ['frame'] });
  // Semantic state and tool activity are already available during the wipe.
  expect(f.source.getGeometry('child')).toEqual(box(30));
  expect(
    f.store
      .getSnapshot()
      .activities.some((activity) => activity.operation === 'look'),
  ).toBe(true);
  f.emit({ kind: 'turn.completed' });
  expect(f.revealPaint().find((item) => item.nodeId === 'child')?.opacity).toBe(
    0,
  );
  expect(f.root.querySelectorAll('g[data-agent-effect="edit"]')).toHaveLength(
    1,
  );
  expect(f.root.querySelector('g[data-agent-effect="look"]')).toBeNull();
  vi.advanceTimersByTime(320);
  expect(f.revealPaint()[0]!.clip).toBe(1);
  expect(f.root.querySelector('g[data-agent-effect="look"]')).toBeNull();
  vi.advanceTimersByTime(160);
  expect(f.revealPaint()).toEqual([]);
  expect(f.root.querySelectorAll('g[data-agent-effect="edit"]')).toHaveLength(
    2,
  );
  expect(f.root.querySelector('g[data-agent-effect="look"]')).not.toBeNull();
  vi.advanceTimersByTime(600);
  expect(f.root.querySelector('g[data-agent-effect="look"]')).not.toBeNull();
  vi.advanceTimersByTime(850);
  expect(f.root.querySelector('g[data-agent-effect="look"]')).toBeNull();
});

it('reveals section content immediately on interaction and clears presentation on disposal', () => {
  const f = fixture();
  f.sectionIds.add('section');
  f.before();
  f.geometry.set('section', box(100));
  f.canonical({
    ...receipt,
    phase: 'applied',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
    nodeIds: ['section'],
    delivery: 'live',
  });
  expect(f.revealPaint()).toHaveLength(1);
  document.dispatchEvent(new Event('pointerdown'));
  expect(f.revealPaint()).toEqual([]);
  f.dispose();
  expect(f.revealPaint()).toEqual([]);
});
