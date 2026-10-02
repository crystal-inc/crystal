/** The captured contour uses the product's 2x raster: 36px overhang,
 * 40px caps, 4px bleed, 6px gutters and 12px shoulder/corner radii.
 * Keep those original bitmap pieces; update their geometry after layout. */
export function syncEditorTabChrome(doc: Document): void {
  const tab = doc.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]',
  );
  const frame = doc.querySelector<HTMLElement>('[data-work-surface-frame]');
  if (!tab || !frame) return;
  const tabRect = tab.getBoundingClientRect();
  const frameRect = frame.getBoundingClientRect();
  if (!tabRect.width || !frameRect.width) return;
  const left = tabRect.left - frameRect.left;
  const right = left + tabRect.width;
  const spriteLeft = Math.round((left - 36) * 2) / 2;
  const spriteRight = Math.round((right + 36) * 2) / 2;
  const contour = frame.querySelector<HTMLElement>(
    '[data-work-surface-frame-contour="tab"]',
  );
  if (contour) {
    contour.style.transform = `translateX(${spriteLeft}px)`;
    contour.style.width = `${spriteRight - spriteLeft}px`;
  }
  const bands = [
    ['band-left', 42, Math.max(0, spriteLeft - 42)],
    [
      'band-right',
      spriteRight,
      Math.max(0, frameRect.width - 42 - spriteRight),
    ],
  ] as const;
  for (const [side, start, width] of bands) {
    const band = frame.querySelector<HTMLElement>(
      `[data-work-surface-frame-contour="${side}"]`,
    );
    if (band) band.style.transform = `translateX(${start}px) scaleX(${width})`;
  }
  const seams = [
    ['left', 18, Math.max(0, left - 12 - 18)],
    ['right', right + 12, Math.max(0, frameRect.width - 18 - right - 12)],
  ] as const;
  for (const [side, start, width] of seams) {
    const seam = frame.querySelector<HTMLElement>(
      `[data-work-surface-frame-top-seam-side="${side}"]`,
    );
    if (seam) {
      seam.style.left = `${start}px`;
      seam.style.width = `${width}px`;
    }
  }
}
