import { describe, it, expect } from 'vitest';
import { createViewport } from '../../../src/frontends/runtime/viewport';
import { makeFakeViewportPort } from './_fakeSideChannels';

describe('createViewport (R5 neutral capability)', () => {
  it('reads center + zoom off the port', () => {
    const port = makeFakeViewportPort({ x: 100, y: 200, zoom: 1.5 });
    const viewport = createViewport(port);

    expect(viewport.center).toEqual({ x: 100, y: 200 });
    expect(viewport.zoom).toBe(1.5);
  });

  it('setting center / zoom writes through the port', () => {
    const port = makeFakeViewportPort();
    const viewport = createViewport(port);

    viewport.center = { x: 42, y: -7 };
    viewport.zoom = 2;

    expect(port.state).toEqual({ x: 42, y: -7, zoom: 2 });
    expect(viewport.center).toEqual({ x: 42, y: -7 });
    expect(viewport.zoom).toBe(2);
  });

  it('scrollAndZoomIntoView frames the given node ids via the port focusBounds', () => {
    const port = makeFakeViewportPort();
    const viewport = createViewport(port);

    viewport.scrollAndZoomIntoView(['a', 'b', 'c']);

    expect(port.focused).toEqual([['a', 'b', 'c']]);
  });
});
