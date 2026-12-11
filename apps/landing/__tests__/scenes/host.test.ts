import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import type { SceneDefinition } from '../../scenes/kit/runtime/clock';
import { SCENE_MESSAGE, startScene } from '../../scenes/kit/runtime/host';

type SceneWindow = Window & typeof globalThis;

function setup({ search = '', reduced = false } = {}) {
  return setupScene({ search, reduced });
}

function setupScene({
  search = '',
  reduced = false,
  segments,
}: {
  search?: string;
  reduced?: boolean;
  segments?: SceneDefinition['segments'];
}) {
  const dom = new JSDOM('<!doctype html><body></body>', {
    pretendToBeVisual: true,
    url: `http://localhost/scenes/test.html${search}`,
  });
  const win = dom.window as unknown as SceneWindow;
  const frames: Array<(now: number) => void> = [];
  const requestAnimationFrame = vi.fn((cb: (now: number) => void) =>
    frames.push(cb),
  );
  win.requestAnimationFrame =
    requestAnimationFrame as unknown as typeof win.requestAnimationFrame;
  win.cancelAnimationFrame = vi.fn();
  win.document.getAnimations = () => [];
  let motionListener: ((event: { matches: boolean }) => void) | undefined;
  const motion = {
    matches: reduced,
    addEventListener: (
      _: string,
      listener: (event: { matches: boolean }) => void,
    ) => {
      motionListener = listener;
    },
  };
  win.matchMedia = vi.fn(() => motion) as unknown as typeof win.matchMedia;
  let fontsReady!: () => void;
  Object.defineProperty(win.document, 'fonts', {
    configurable: true,
    value: { ready: new Promise<void>((resolve) => (fontsReady = resolve)) },
  });
  const render = vi.fn();
  const scene: SceneDefinition = {
    id: 'test',
    duration: 10000,
    still: 7000,
    loop: true,
    labels: {},
    segments,
    render,
  };
  const clock = startScene(scene, win);
  const send = (data: unknown, origin = win.location.origin) =>
    win.dispatchEvent(new win.MessageEvent('message', { data, origin }));
  const flush = (now: number) => frames.splice(0).forEach((cb) => cb(now));
  const setReduced = (matches: boolean) => {
    motion.matches = matches;
    motionListener?.({ matches });
  };
  const setHidden = (hidden: boolean) => {
    Object.defineProperty(win.document, 'hidden', {
      configurable: true,
      value: hidden,
    });
    win.document.dispatchEvent(new win.Event('visibilitychange'));
  };
  return {
    win,
    clock,
    render,
    send,
    flush,
    fontsReady,
    setReduced,
    setHidden,
    requestAnimationFrame,
  };
}

const play = { type: SCENE_MESSAGE, action: 'play' };
const pause = { type: SCENE_MESSAGE, action: 'pause' };

describe('scene host', () => {
  it('ignores messages from another origin', () => {
    const { clock, send } = setup();
    send(play, 'https://evil.example');
    expect(clock.playing).toBe(false);
  });

  it('pauses where it is and goes on from there when played again', () => {
    const { clock, send, flush } = setup();
    send(play);
    flush(0);
    flush(1500);
    expect(clock.time).toBe(1500);
    send(pause);
    expect(clock.playing).toBe(false);
    expect(clock.time).toBe(1500);
    send(play);
    expect(clock.time).toBe(1500);
    expect(clock.playing).toBe(true);
  });

  it('plays a named segment from its start, loops in it, and switches segments', () => {
    const { clock, send, flush } = setupScene({
      segments: { chat: [0, 6000], mcp: [6000, 10000] },
    });
    send({ ...play, segment: 'mcp' });
    expect(clock.time).toBe(6000);
    flush(0);
    flush(4500);
    expect(clock.time).toBe(6500);
    // The same segment again changes nothing; another starts that one.
    send({ ...play, segment: 'mcp' });
    expect(clock.time).toBe(6500);
    send({ ...play, segment: 'chat' });
    expect(clock.time).toBe(0);
    send(pause);
    send({ ...play, segment: 'mcp' });
    send(pause);
    expect(clock.time).toBe(6000);
  });

  it('?view=terminal marks the page for that view', () => {
    const { win } = setup({ search: '?view=terminal' });
    expect(win.document.documentElement.dataset.view).toBe('terminal');
  });

  it('?t=4200 renders 4200 and stays paused', () => {
    const { clock, render, send } = setup({ search: '?t=4200' });
    expect(render).toHaveBeenLastCalledWith(4200);
    send(play);
    expect(clock.playing).toBe(false);
  });

  it('reduced motion shows the still and ignores play', () => {
    const { clock, render, send } = setup({ reduced: true });
    expect(render).toHaveBeenLastCalledWith(7000);
    send(play);
    expect(clock.playing).toBe(false);
  });

  it('turning reduced motion on while playing jumps to the still', () => {
    const { clock, render, send, setReduced } = setup();
    send(play);
    setReduced(true);
    expect(clock.playing).toBe(false);
    expect(render).toHaveBeenLastCalledWith(7000);
  });

  it('__scene.seek resolves only after fonts are ready', async () => {
    const { win, render, flush, fontsReady } = setup({ search: '?capture' });
    let done = false;
    const seeking = win.__scene.seek(3000).then(() => (done = true));
    expect(render).toHaveBeenLastCalledWith(3000);
    await Promise.resolve();
    flush(0);
    expect(done).toBe(false);
    fontsReady();
    for (let i = 0; i < 5 && !done; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush(0);
    }
    await seeking;
    expect(done).toBe(true);
  });

  it('?preview mounts the scrubber', () => {
    const { win } = setup({ search: '?preview' });
    expect(
      win.document.querySelector('[aria-label="Scene time"]'),
    ).not.toBeNull();
  });

  it('a page without ?preview has no scrubber', () => {
    const { win } = setup();
    expect(win.document.querySelector('[aria-label="Scene time"]')).toBeNull();
  });

  it('a hidden document requests no frames', () => {
    const { clock, send, setHidden, requestAnimationFrame } = setup();
    setHidden(true);
    send(play);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    setHidden(false);
    expect(clock.playing).toBe(true);
    expect(requestAnimationFrame).toHaveBeenCalled();
  });
});
