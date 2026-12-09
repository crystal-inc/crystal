/** The highest density a web capture renders at, whatever the display. */
const MAX_CAPTURE_PIXEL_RATIO = 3;

/**
 * The device pixel ratio a web page is captured at for a display of `devicePixelRatio`:
 * rounded UP to a whole ratio (a 1.5× display captures at 2×, so rasters stay sharp on it)
 * and held within 1–3. Every capture — the dashboard's Import from web and the built-in
 * browser's Insert and Copy — asks for this one ratio, so the same page on the same display
 * comes back at the same resolution whichever way it was captured.
 */
export function capturePixelRatio(devicePixelRatio: number): number {
  return Number.isFinite(devicePixelRatio)
    ? Math.max(
        1,
        Math.min(MAX_CAPTURE_PIXEL_RATIO, Math.ceil(devicePixelRatio)),
      )
    : 1;
}
