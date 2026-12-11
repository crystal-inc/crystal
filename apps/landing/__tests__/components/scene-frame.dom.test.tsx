import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SceneFrame } from '../../src/components/scene-frame';

type Observed = (entries: Array<{ isIntersecting: boolean }>) => void;

function observeIntersections() {
  const callbacks: Observed[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: Observed) {
        callbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  return (isIntersecting: boolean) =>
    callbacks.forEach((callback) => callback([{ isIntersecting }]));
}

function renderFrame(props: { held?: boolean; segment?: string } = {}) {
  const { container } = render(
    <SceneFrame
      label='The editor during one agent turn'
      src='/scenes/agent-turn.html'
      width={1280}
      {...props}
    />,
  );
  const frame = container.querySelector('iframe')!;
  const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
  return { container, frame, postMessage };
}

describe('SceneFrame', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lets the wheel and pointer reach the page under the scene', () => {
    observeIntersections();
    const { frame } = renderFrame();
    // The landing scrolls with Lenis on its own window; events that land in
    // the scene's document never reach it, so the page would stop scrolling.
    expect(frame.style.pointerEvents).toBe('none');
  });

  it('covers the scene with a layer of the page, for WebKit', () => {
    observeIntersections();
    const { frame } = renderFrame();
    // WebKit sends the wheel to the frame under it whatever its
    // pointer-events; a later, absolutely placed sibling makes the area the
    // page's own.
    const cover = frame.nextElementSibling as HTMLElement | null;
    expect(cover?.hasAttribute('data-scene-cover')).toBe(true);
    expect(cover?.style.position).toBe('absolute');
    expect(cover?.style.inset).toBe('0px');
  });

  it('embeds the scene as an inert page described by its label', () => {
    observeIntersections();
    const { container, frame } = renderFrame();
    const figure = container.querySelector('[role="img"]');
    expect(figure?.getAttribute('aria-label')).toBe(
      'The editor during one agent turn',
    );
    expect(frame.getAttribute('src')).toBe('/scenes/agent-turn.html');
    expect(frame.hasAttribute('inert')).toBe(true);
    expect(frame.getAttribute('aria-hidden')).toBe('true');
  });

  it('posts play when it enters the viewport and pause when it leaves', () => {
    const intersect = observeIntersections();
    const { postMessage } = renderFrame();
    intersect(true);
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: 'crystal-scene', action: 'play' },
      location.origin,
    );
    intersect(false);
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: 'crystal-scene', action: 'pause' },
      location.origin,
    );
  });

  it('stays paused while held, then plays the segment the page names', async () => {
    const intersect = observeIntersections();
    const { container, postMessage } = renderFrame({
      held: true,
      segment: 'chat',
    });
    const box = container.querySelector('[role="img"]') as HTMLElement;
    intersect(true);
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: 'crystal-scene', action: 'pause' },
      location.origin,
    );
    box.removeAttribute('data-scene-hold');
    box.dataset.sceneSegment = 'mcp';
    // MutationObserver callbacks run as a microtask.
    await Promise.resolve();
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: 'crystal-scene', action: 'play', segment: 'mcp' },
      location.origin,
    );
  });
});
