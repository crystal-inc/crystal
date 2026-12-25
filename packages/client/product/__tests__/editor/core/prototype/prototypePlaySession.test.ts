import { describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { CanvasPlaySession } from '@repo/renderer';
import {
  PrototypePlaySession,
  type PrototypeClock,
} from '@/features/editor/core/prototype/prototypePlaySession';
import { MIN_AFTER_DELAY_MS } from '@/features/editor/core/prototype/prototypePlayer';
import { PROTOTYPE_STAGE_ID } from '@/features/editor/core/prototype/prototypeStagePresenter';
import {
  ValueScene,
  afterDelay,
  click,
  interactions,
  navigateTo,
} from './_prototypeScene';

/**
 * The prototype data rides on node VALUES (`ValueScene`); the LocalScene the
 * session draws through sits over a standalone graph holding the same frames.
 * Once the engine stores the `prototype` component, one graph can serve both.
 */
function setup() {
  const scene = new ValueScene()
    .add('home', { x: 0, y: 0, width: 400, height: 800 })
    .add('button', {
      type: 'rect',
      parentId: 'home',
      prototype: interactions(
        click(
          navigateTo('detail', {
            kind: 'dissolve',
            durationMs: 100,
            easing: 'linear',
          }),
        ),
      ),
    })
    .add('detail', {
      x: 1000,
      y: 0,
      width: 400,
      height: 800,
      prototype: interactions(afterDelay(500, navigateTo('home'))),
    });
  const graph = createStandaloneSceneGraph();
  for (const id of ['home', 'detail'])
    graph.addNode({
      ...scene.getNode(id)!,
      components: createTestNode('frame', {
        transform: scene.getNode(id)!.components.transform,
      }).components,
    });
  graph.addNode({ ...createTestNode('rect'), id: 'button' }, 'home');
  const localScene = new LocalScene(graph);

  let now = 0;
  const frames: (() => void)[] = [];
  const timers: { at: number; run: () => void }[] = [];
  const clock: PrototypeClock = {
    now: () => now,
    requestFrame: (run) => {
      frames.push(run);
      return () => frames.splice(frames.indexOf(run), 1);
    },
    setTimer: (run, ms) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => timers.splice(timers.indexOf(timer), 1);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const run of frames.splice(0)) run();
    for (const timer of timers.filter((t) => t.at <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.run();
    }
  };

  let session: CanvasPlaySession | null = null;
  const release = vi.fn(() => {
    session = null;
  });
  const restoreCamera = vi.fn();
  const fit = vi.fn(() => restoreCamera);
  const sceneListeners = new Set<() => void>();
  const onEnded = vi.fn();
  const onView = vi.fn();
  const onDeadClick = vi.fn();
  const measureHotspots = vi.fn((ids: readonly string[]) =>
    ids.map((nodeId) => ({
      nodeId,
      corners: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ] as const,
    })),
  );
  const started = PrototypePlaySession.start(
    {
      scene: Object.assign(scene, {
        subscribeAll: (listener: () => void) => {
          sceneListeners.add(listener);
          return () => sceneListeners.delete(listener);
        },
      }),
      localScene,
      play: {
        start: (s) => {
          session = s;
          return release;
        },
      },
      camera: { fit },
      clock,
      onEnded,
      onView,
      onDeadClick,
      measureHotspots,
    },
    { frameId: 'home', name: 'Home' },
  )!;
  return {
    onView,
    onDeadClick,
    started,
    localScene,
    graph,
    clickNode: (id: string | null) => session!.onClick(id),
    isInteractive: (id: string | null) => session!.isInteractive!(id),
    advance,
    frames,
    timers,
    fit,
    restoreCamera,
    release,
    onEnded,
    scene,
    notifyScene: () => sceneListeners.forEach((l) => l()),
  };
}

describe('PrototypePlaySession', () => {
  it('frames the flow start and shows only it', () => {
    const { localScene, fit } = setup();
    expect(fit).toHaveBeenCalledWith('home');
    expect(localScene.getEffectiveChildIds(null)).toEqual([PROTOTYPE_STAGE_ID]);
    expect(localScene.getEffectiveChildIds(PROTOTYPE_STAGE_ID)).toEqual([
      'home',
    ]);
  });

  it('routes canvas clicks to the player and animates the transition frame by frame', () => {
    const t = setup();
    expect(t.isInteractive('button')).toBe(true);
    expect(t.isInteractive('home')).toBe(false);
    t.clickNode('button');
    expect(t.started.screenId).toBe('detail');
    expect(t.localScene.getEffectiveChildIds(PROTOTYPE_STAGE_ID)).toEqual([
      'home',
      'detail',
    ]);
    expect(t.frames).toHaveLength(1);
    t.advance(50);
    expect(
      t.localScene.getEffectiveNode('detail')!.components.appearance.opacity,
    ).toBeCloseTo(0.5);
    // The incoming screen is placed on the stage, not where it sits on the page.
    expect(
      t.localScene.getEffectiveNode('detail')!.components.transform.x,
    ).toBe(0);
    t.advance(60);
    expect(t.frames).toHaveLength(0);
    expect(t.localScene.getEffectiveChildIds(PROTOTYPE_STAGE_ID)).toEqual([
      'detail',
    ]);
  });

  it('fires an after-delay interaction through one timer, not a frame loop', () => {
    const t = setup();
    t.clickNode('button');
    t.advance(100);
    expect(t.frames).toHaveLength(0);
    expect(t.timers).toHaveLength(1);
    t.advance(500);
    expect(t.started.screenId).toBe('home');
    expect(t.timers).toHaveLength(0);
  });

  it('a zero-delay cycle schedules one frame-length timer per step, never a same-instant loop', () => {
    const t = setup();
    t.scene
      .add('a', { prototype: interactions(afterDelay(0, navigateTo('b'))) })
      .add('b', { prototype: interactions(afterDelay(0, navigateTo('a'))) });
    t.started.exit();
    const timers: number[] = [];
    let session: CanvasPlaySession | null = null;
    const cycling = PrototypePlaySession.start(
      {
        scene: Object.assign(t.scene, { subscribeAll: () => () => {} }),
        localScene: t.localScene,
        play: {
          start: (s) => {
            session = s;
            return () => {};
          },
        },
        camera: { fit: () => () => {} },
        clock: {
          now: () => 0,
          requestFrame: () => () => {},
          setTimer: (_run, ms) => {
            timers.push(ms);
            return () => {};
          },
        },
        onEnded: () => {},
      },
      { frameId: 'a', name: 'A' },
    )!;
    expect(session).not.toBeNull();
    expect(cycling.screenId).toBe('a');
    expect(timers).toEqual([MIN_AFTER_DELAY_MS]);
    cycling.exit();
  });

  it('sleeps when nothing is pending', () => {
    const t = setup();
    expect(t.frames).toHaveLength(0);
    expect(t.timers).toHaveLength(0);
  });

  it('exit releases the pointer, the canvas overlay and the camera', () => {
    const t = setup();
    t.clickNode('button');
    t.started.exit();
    expect(t.release).toHaveBeenCalledOnce();
    expect(t.restoreCamera).toHaveBeenCalledOnce();
    expect(t.localScene.isEmpty()).toBe(true);
    expect(t.frames).toHaveLength(0);
    t.started.exit();
    expect(t.release).toHaveBeenCalledOnce();
  });

  it('a start whose first frame cannot be drawn gives back all it took', () => {
    const t = setup();
    t.started.exit();
    const released: string[] = [];
    const take = (what: string) => () => released.push(what);
    const subscribe = vi.spyOn(t.localScene, 'subscribe');
    const releaseLayout = vi.fn();
    subscribe.mockReturnValue(releaseLayout);
    expect(() =>
      PrototypePlaySession.start(
        {
          scene: Object.assign(t.scene, {
            subscribeAll: () => take('scene'),
          }),
          localScene: t.localScene,
          play: { start: () => take('pointer') },
          camera: { fit: () => take('camera') },
          clock: {
            now: () => 0,
            requestFrame: () => take('frame'),
            setTimer: () => take('timer'),
          },
          onEnded: t.onEnded,
          measureHotspots: () => {
            throw new Error('cannot be drawn');
          },
        },
        { frameId: 'home', name: 'Home' },
      ),
    ).toThrow('cannot be drawn');
    expect(released.sort()).toEqual(['camera', 'pointer', 'scene']);
    expect(releaseLayout).toHaveBeenCalledOnce();
    expect(t.localScene.isEmpty()).toBe(true);
    expect(t.onEnded).not.toHaveBeenCalled();
  });

  it('ends itself when the screen it shows leaves the page', () => {
    const t = setup();
    t.scene.remove('home').remove('button');
    t.notifyScene();
    expect(t.onEnded).toHaveBeenCalledOnce();
    expect(t.release).toHaveBeenCalledOnce();
  });

  it('restart returns to the flow start', () => {
    const t = setup();
    t.clickNode('button');
    t.advance(200);
    t.started.restart();
    expect(t.started.screenId).toBe('home');
  });
});

describe('what the session shows about itself', () => {
  it('publishes the screen, its depth, Back and the hotspots — only on change', () => {
    const t = setup();
    expect(t.started.currentView).toMatchObject({
      screenId: 'home',
      screenName: 'home',
      step: 1,
      canGoBack: false,
      hotspots: [{ nodeId: 'button' }],
    });
    const published = t.onView.mock.calls.length;
    t.notifyScene();
    expect(t.onView.mock.calls.length).toBe(published);

    t.clickNode('button');
    // Mid-transition the layers move, so no hotspot is reported.
    expect(t.started.currentView).toMatchObject({
      screenId: 'detail',
      step: 2,
      canGoBack: true,
      hotspots: [],
    });
    t.advance(200);
    t.started.back();
    expect(t.started.currentView).toMatchObject({ screenId: 'home', step: 1 });
  });

  it('reports a click nothing answered, and only that', () => {
    const t = setup();
    t.clickNode('home');
    t.clickNode(null);
    expect(t.onDeadClick).toHaveBeenCalledTimes(2);
    t.clickNode('button');
    expect(t.onDeadClick).toHaveBeenCalledTimes(2);
  });
});
