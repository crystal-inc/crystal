/** Move to a caller-planned scene without yielding a frame at an intermediate viewport. */
export function scrollCaptureViewport({
  x,
  y,
}: {
  x: number;
  y: number;
}): void {
  if (scrollX !== x || scrollY !== y)
    scrollTo({ left: x, top: y, behavior: 'instant' });
}
