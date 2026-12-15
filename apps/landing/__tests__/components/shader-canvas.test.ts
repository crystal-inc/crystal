import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectShaderCanvas } from '../../src/components/shader-canvas';

/**
 * The display drives frames; the program's rate decides which of them draw.
 * A 120 Hz display is played frame by frame against a WebGL stand-in that
 * counts draws.
 */
const DISPLAY_HZ = 120;

let frames: FrameRequestCallback[] = [];
let now = 0;
let draws = 0;
let resizeObservers: ResizeObserverCallback[] = [];

function fakeGl() {
  return new Proxy(
    {
      getShaderParameter: () => true,
      getProgramParameter: () => true,
      createShader: () => ({}),
      createProgram: () => ({}),
      createBuffer: () => ({}),
      getUniformLocation: () => ({}),
      getAttribLocation: () => 0,
      getExtension: () => null,
      drawArrays: () => {
        draws += 1;
      },
    } as Record<string, unknown>,
    { get: (target, key) => target[key as string] ?? (() => undefined) },
  );
}

/** Runs the display for `count` frames, answering every pending request. */
function runFrames(count: number) {
  for (let frame = 0; frame < count; frame += 1) {
    now += 1000 / DISPLAY_HZ;
    const pending = frames;
    frames = [];
    for (const callback of pending) callback(now);
  }
}

beforeEach(() => {
  frames = [];
  now = 0;
  draws = 0;
  resizeObservers = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeObservers.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => fakeGl() as unknown as WebGLRenderingContext,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('connectShaderCanvas frame rate', () => {
  it('draws a program at 30 frames a second on a 120 Hz display by default', () => {
    const disconnect = connectShaderCanvas(document.createElement('canvas'), {
      source: 'void main() {}',
    });
    runFrames(2 * DISPLAY_HZ);
    expect(draws).toBeGreaterThanOrEqual(59);
    expect(draws).toBeLessThanOrEqual(61);
    disconnect?.();
  });

  it('draws at the rate a program asks for', () => {
    const disconnect = connectShaderCanvas(document.createElement('canvas'), {
      source: 'void main() {}',
      frameRate: 60,
    });
    runFrames(2 * DISPLAY_HZ);
    expect(draws).toBeGreaterThanOrEqual(119);
    expect(draws).toBeLessThanOrEqual(121);
    disconnect?.();
  });

  it('draws at once after a resize, between its frames', () => {
    const canvas = document.createElement('canvas');
    const disconnect = connectShaderCanvas(canvas, {
      source: 'void main() {}',
    });
    // Draws fall on frames 1, 5, 9…: after frame 118 the next, 119, is
    // too soon for the rate.
    runFrames(118);
    const before = draws;
    runFrames(1);
    expect(draws).toBe(before);

    for (const callback of resizeObservers) callback([], {} as ResizeObserver);
    runFrames(1);
    expect(draws).toBe(before + 1);
    disconnect?.();
  });

  it('draws a still program once, and again only when it is resized', () => {
    const disconnect = connectShaderCanvas(document.createElement('canvas'), {
      source: 'void main() {}',
      still: true,
    });
    runFrames(2 * DISPLAY_HZ);
    expect(draws).toBe(1);
    expect(frames).toHaveLength(0);

    for (const callback of resizeObservers) callback([], {} as ResizeObserver);
    runFrames(DISPLAY_HZ);
    expect(draws).toBe(2);
    disconnect?.();
  });
});
