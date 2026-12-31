import { afterEach, describe, expect, it, vi } from 'vitest';
import { canvasPixelSize } from '../../src/render-core/canvasPixelSize';

afterEach(() => vi.unstubAllGlobals());

/** A box `width` device pixels wide whose edge sits `left` device pixels in. */
function container(density: number, left: number, width: number): HTMLElement {
  vi.stubGlobal('devicePixelRatio', density);
  const element = document.createElement('div');
  const css = { left: left / density, width: width / density };
  Object.defineProperty(element, 'clientWidth', {
    value: Math.round(css.width),
  });
  Object.defineProperty(element, 'clientHeight', { value: 600 });
  element.getBoundingClientRect = () =>
    new DOMRect(css.left, 0, css.width, 600);
  return element;
}

describe('canvasPixelSize', () => {
  it('uses the measured device box when rounding would be off by one', () => {
    const box = container(1.25, 0, 800);
    expect(canvasPixelSize(box, { inlineSize: 801, blockSize: 750 })).toEqual({
      width: 801,
      height: 750,
    });
  });

  it.each([1, 1.1, 1.25, 1.5, 2])(
    'counts the device pixels of a window of any width at density %s',
    (density) => {
      vi.stubGlobal(
        'ResizeObserverEntry',
        class {
          get devicePixelContentBoxSize() {
            return [];
          }
        },
      );
      for (let width = 1900; width < 1940; width += 1) {
        expect(canvasPixelSize(container(density, 0, width)).width).toBe(width);
        expect(canvasPixelSize(container(density, 303, width)).width).toBe(
          width,
        );
      }
    },
  );

  it('follows whole CSS pixels where the browser places a canvas on them', () => {
    // WebKit: an 801 device pixel box at density 2 shows its canvas over 802.
    expect(canvasPixelSize(container(2, 0, 801))).toEqual({
      width: 802,
      height: 1200,
    });
  });
});
