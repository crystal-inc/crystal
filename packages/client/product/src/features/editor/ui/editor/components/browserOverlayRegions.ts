import { createCacheScope } from '@repo/shared';
import type { BrowserViewOcclusion } from '@/platform/BrowserHost';

const OVERLAYS =
  '[role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], [data-popover-content], [data-context-menu-portal], [data-browser-overlay], [data-browser-animated-overlay], [data-canvas-pip], [data-app-pip], [data-pip-restore-handle]';
const PIP = '[data-canvas-pip], [data-app-pip]';
// Module-owned: computed CSS color strings are immutable parse results.
// At most 32 entries survive; CSS/theme changes use their new computed string.
const colors = createCacheScope().boundedMap<
  string,
  readonly [number, number, number, number]
>(32);

function backdropColor(css: string): readonly [number, number, number, number] {
  const cached = colors.get(css);
  if (cached) return cached;
  // Let the browser parse its computed color, including color()/color-mix(),
  // instead of duplicating CSS color syntax in the native adapter.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return [0, 0, 0, 0];
  context.fillStyle = css;
  context.fillRect(0, 0, 1, 1);
  const data = context.getImageData(0, 0, 1, 1).data;
  const color: readonly [number, number, number, number] = [
    (data[0] ?? 0) / 255,
    (data[1] ?? 0) / 255,
    (data[2] ?? 0) / 255,
    (data[3] ?? 0) / 255,
  ];
  colors.set(css, color);
  return color;
}

function overlayBounds(
  element: HTMLElement,
  observe: (element: HTMLElement) => void,
): DOMRect {
  const bounds = element.getBoundingClientRect();
  const viewport = element.closest<HTMLElement>('[data-browser-overlay-clip]');
  if (!viewport) return bounds;
  observe(viewport);
  const clip = viewport.getBoundingClientRect();
  const left = Math.max(bounds.left, clip.left);
  const top = Math.max(bounds.top, clip.top);
  return new DOMRect(
    left,
    top,
    Math.min(bounds.right, clip.right) - left,
    Math.min(bounds.bottom, clip.bottom) - top,
  );
}

/** One composition policy for every browser pane and shared overlay.
 * Full-screen modal backdrops are not opaque holes: only their actual panel
 * cuts through the guest. The native backdrop preserves the live page beneath. */
export function browserOverlayRegions(
  browserSurface: HTMLElement,
  browser: DOMRect,
  observe: (element: HTMLElement) => void,
): BrowserViewOcclusion[] {
  const regions: BrowserViewOcclusion[] = [];
  const surfaces = new Set<HTMLElement>();
  const browserPip = browserSurface.closest(PIP);
  const add = (
    element: HTMLElement,
    kind: 'cutout' | 'backdrop',
    transparent = false,
  ) => {
    observe(element);
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none') return;
    const bounds = overlayBounds(element, observe);
    if (
      bounds.width <= 0 ||
      bounds.height <= 0 ||
      bounds.left >= browser.right ||
      bounds.right <= browser.left ||
      bounds.top >= browser.bottom ||
      bounds.bottom <= browser.top
    )
      return;
    const radius =
      Number.parseFloat(style.borderRadius) ||
      Number.parseFloat(
        getComputedStyle(element.firstElementChild ?? element).borderRadius,
      ) ||
      0;
    const shadows =
      kind === 'cutout' && element.matches(PIP)
        ? [
            {
              blur: 2,
              color: backdropColor(
                style
                  .getPropertyValue('--app-work-surface-shadow-tight')
                  .trim(),
              ),
            },
            {
              blur: 16,
              color: backdropColor(
                style
                  .getPropertyValue('--app-work-surface-shadow-ambient')
                  .trim(),
              ),
            },
          ].filter((shadow) => shadow.color[3] > 0)
        : [];
    let border: BrowserViewOcclusion['border'];
    if (transparent) {
      const edge = getComputedStyle(element, '::after');
      const width = Number.parseFloat(edge.borderTopWidth) || 0;
      if (width > 0) {
        const color = backdropColor(edge.borderTopColor);
        if (color[3] > 0) border = { width, color };
      }
    }
    regions.push({
      kind,
      interactive: kind === 'backdrop' || style.pointerEvents !== 'none',
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      radius,
      ...(border ? { border } : {}),
      ...(shadows.length ? { shadows } : {}),
      ...(kind === 'backdrop'
        ? {
            color: transparent
              ? ([0, 0, 0, 0] as const)
              : backdropColor(style.backgroundColor),
          }
        : {}),
    });
  };
  for (const overlay of document.querySelectorAll<HTMLElement>(OVERLAYS)) {
    if (overlay.hasAttribute('data-dialog-backdrop')) {
      add(overlay, 'backdrop');
      const panel = overlay.querySelector<HTMLElement>(
        ':scope > [data-dialog-surface]',
      );
      // A transparent stage can mark its painted elements individually.
      if (panel && !panel.querySelector('[data-browser-overlay-content]'))
        surfaces.add(panel);
    } else if (overlay === browserPip) {
      // Keep the guest painted inside the read-only miniature. Input goes to
      // its swap surface, while browsers underneath use the frame as a cutout.
      add(overlay, 'backdrop', true);
    } else surfaces.add(overlay);
  }
  // A listbox inside a dialog is already covered by its panel. Deduplication
  // keeps native masks bounded while portals outside the panel remain separate.
  for (const surface of surfaces) {
    if (
      ![...surfaces].some(
        (other) => other !== surface && other.contains(surface),
      )
    )
      add(surface, 'cutout');
  }
  return regions;
}
