/**
 * How many device pixels the canvas filling `container` covers on screen. Its
 * backing store must have exactly that many: one more or less and the browser
 * resamples the whole canvas, which blurs it in bands.
 *
 * `clientWidth × density` is not that number at a fractional density (Windows at
 * 125% or 150%, a zoomed page), because `clientWidth` is rounded to whole CSS
 * pixels. Chromium and Firefox put the edges of a box on device pixels. WebKit puts
 * a canvas on CSS pixels, where the product is right. Only the first two also report
 * a box in device pixels, which is what tells them apart here.
 */
export function canvasPixelSize(
  container: HTMLElement,
  measured?: ResizeObserverSize,
): {
  width: number;
  height: number;
} {
  // The editor uses horizontal writing mode. Browser snapping can differ
  // from the estimate used before the first observation arrives.
  if (measured)
    return { width: measured.inlineSize, height: measured.blockSize };
  const density = window.devicePixelRatio || 1;
  const placesBoxesOnDevicePixels =
    typeof ResizeObserverEntry === 'function' &&
    'devicePixelContentBoxSize' in ResizeObserverEntry.prototype;
  if (!placesBoxesOnDevicePixels) {
    return {
      width: Math.round(container.clientWidth * density),
      height: Math.round(container.clientHeight * density),
    };
  }
  const { left, right, top, bottom } = container.getBoundingClientRect();
  const pixels = (from: number, to: number) =>
    Math.round(to * density) - Math.round(from * density);
  return { width: pixels(left, right), height: pixels(top, bottom) };
}
