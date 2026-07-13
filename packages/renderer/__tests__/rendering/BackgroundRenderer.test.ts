/**
 * BackgroundRenderer — live canvas-background preview off the keyed presence
 * overlay.
 *
 * A canvas-background docState gesture writes the pending background to the
 * keyed presence slot `gesture/canvasBackground` WITHOUT committing to the doc.
 * BackgroundRenderer must render THAT background over the committed one while
 * the slot is set, revert to the committed background when it clears, and wake
 * the render loop (requestRender) on every keyed change.
 *
 * Pixi is mocked at module level via `pixiStub()` — the renderer only touches
 * `new Graphics()` + the fake app's `renderer.background.color`, which is the
 * one surface these assertions read.
 */
import { describe, it, expect, vi } from 'vitest';
import { pixiStub, makeFakeContainer } from './_pixiTestEnv';

vi.mock('pixi.js', () => pixiStub());

import { cssToPixi } from '@repo/paint';
import type { EngineContext } from '../../src/core/EnginePlugin';
import type { DirtyFlags } from '../../src/types';
import type {
  GesturePresence,
  KeyedPresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import { BackgroundRenderer } from '../../src/rendering/BackgroundRenderer';

const COMMITTED_BG = 0xf5f5f5;
const SLOT = 'gesture/canvasBackground';

/** Presence whose keyed slots the test drives directly; subscribeKeyed fans
 *  changes to matching listeners (exact-key match is all this test needs). */
function makeKeyedPresence() {
  const keyed = new Map<string, unknown>();
  const subs = new Set<{ pattern: string; cb: () => void }>();
  const presence: PresenceProvider = {
    getLocalPresence: () => null,
    setLocalPresence: () => {},
    getRemotePresences: () => new Map<number, GesturePresence>(),
    subscribe: () => () => {},
    setLocalKey: (k, v) => {
      if (v === null) keyed.delete(k);
      else keyed.set(k, v);
      for (const s of subs) if (s.pattern === k) s.cb();
    },
    setSharedKey: () => {},
    getKeyedPresences: () =>
      new Map<string, KeyedPresence>([['local', Object.fromEntries(keyed)]]),
    subscribeKeyed: (pattern, cb) => {
      const entry = { pattern, cb: () => cb('local', pattern, keyed.get(pattern)) };
      subs.add(entry);
      return () => subs.delete(entry);
    },
  };
  return { presence, keyed };
}

function setup() {
  const { presence, keyed } = makeKeyedPresence();
  const app = {
    renderer: { background: { color: 0 } },
    screen: { width: 100, height: 100 },
  };
  const requestRender = vi.fn();
  const ctx = {
    app,
    layers: { background: makeFakeContainer() },
    state: {
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getTheme: () => ({
        theme: 'light' as const,
        dotColor: 0xcccccc,
        background: COMMITTED_BG,
        primaryColor: 0x4f6ef7,
        selectionColor: 0x4f6ef7,
        backgroundPattern: 'dots' as const,
        canvasColor: '#f5f5f5',
      }),
    },
    presence,
    requestRender,
  } as unknown as EngineContext;

  const renderer = new BackgroundRenderer();
  renderer.init(ctx);
  const redraw = () => renderer.update({} as DirtyFlags);
  return { renderer, app, keyed, presence, requestRender, redraw };
}

describe('BackgroundRenderer — canvas-background keyed override', () => {
  it('renders the committed background when no override slot is set', () => {
    const { app, redraw } = setup();
    redraw();
    expect(app.renderer.background.color).toBe(COMMITTED_BG);
  });

  it('renders the keyed override background over the committed one while the slot is set', () => {
    const { app, presence, redraw } = setup();
    presence.setLocalKey(SLOT, { pattern: 'dots', color: '#abcdef' });
    redraw();
    expect(app.renderer.background.color).toBe(cssToPixi('#abcdef'));
  });

  it('reverts to the committed background when the slot clears (gesture release)', () => {
    const { app, presence, redraw } = setup();
    presence.setLocalKey(SLOT, { pattern: 'plain', color: '#101010' });
    redraw();
    expect(app.renderer.background.color).toBe(cssToPixi('#101010'));

    presence.setLocalKey(SLOT, null);
    redraw();
    expect(app.renderer.background.color).toBe(COMMITTED_BG);
  });

  it('ignores a malformed override value (falls through to committed)', () => {
    const { app, presence, redraw } = setup();
    presence.setLocalKey(SLOT, { color: '#abcdef' }); // missing pattern
    redraw();
    expect(app.renderer.background.color).toBe(COMMITTED_BG);
  });

  it('wakes the render loop (requestRender) on every keyed override change', () => {
    const { presence, requestRender } = setup();
    expect(requestRender).not.toHaveBeenCalled();

    presence.setLocalKey(SLOT, { pattern: 'dots', color: '#abcdef' });
    expect(requestRender).toHaveBeenCalledTimes(1);

    presence.setLocalKey(SLOT, null);
    expect(requestRender).toHaveBeenCalledTimes(2);
  });

  it('unsubscribes the keyed wake on destroy', () => {
    const { renderer, presence, requestRender } = setup();
    renderer.destroy();
    presence.setLocalKey(SLOT, { pattern: 'dots', color: '#abcdef' });
    expect(requestRender).not.toHaveBeenCalled();
  });
});
