import { EyedropperHandler, type RenderCoreCanvasEngine } from '@repo/renderer';
import {
  rgbaToCss,
  rgbaToHex,
  rgbaToHsla,
  rgbaToHsva,
  type RGBA,
} from '@repo/paint';
import type { CanvasEyedropperPort } from '../engine/currentCanvasEngine';

const LOUPE_SIZE = 117;
const LOUPE_BORDER_SIZE = 3;
const LOUPE_PIXEL_SIZE = (LOUPE_SIZE - 2 * LOUPE_BORDER_SIZE) / 7;

function formattedColor(color: RGBA, format: number): string {
  if (format === 1)
    return `rgb(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)})`;
  if (format === 2) {
    const hsl = rgbaToHsla(color);
    return `hsl(${Math.round(hsl.h)}, ${Math.round(hsl.s * 100)}%, ${Math.round(hsl.l * 100)}%)`;
  }
  if (format === 3) {
    const hsb = rgbaToHsva(color);
    return `hsb(${Math.round(hsb.h)}, ${Math.round(hsb.s * 100)}%, ${Math.round(hsb.v * 100)}%)`;
  }
  return rgbaToHex(color).toUpperCase();
}

/** Product-owned pixel readout; the renderer owns sampling and pointer routing. */
export function createCanvasEyedropperPort(
  interactions: RenderCoreCanvasEngine['interactions'],
  canvas: HTMLCanvasElement,
): CanvasEyedropperPort {
  const handler = interactions
    .getPlugins()
    .find(
      (plugin): plugin is EyedropperHandler =>
        plugin instanceof EyedropperHandler,
    );
  return {
    start(session) {
      if (!handler) {
        session.onCancel();
        return () => {};
      }
      handler.cancel();
      const previousMode = interactions.getMode();
      const preview = document.createElement('div');
      preview.className =
        'pointer-events-none fixed z-[2000] flex flex-col items-center gap-1.5 text-label';
      preview.style.display = 'none';
      preview.style.transform = 'translateX(-50%)';
      const loupe = document.createElement('div');
      loupe.setAttribute('role', 'img');
      loupe.setAttribute('aria-label', 'Magnified canvas pixels');
      loupe.className = 'grid shrink-0 overflow-hidden rounded-full';
      loupe.style.width = `${LOUPE_SIZE}px`;
      loupe.style.height = `${LOUPE_SIZE}px`;
      loupe.style.boxSizing = 'border-box';
      loupe.style.border = `${LOUPE_BORDER_SIZE}px solid var(--floating-bg)`;
      const value = document.createElement('span');
      value.className =
        'whitespace-nowrap px-2.5 py-1.5 text-center text-label tabular-nums';
      value.style.borderRadius = '12px';
      for (const surface of [loupe, value]) {
        surface.setAttribute('data-floating-container', '');
        surface.style.backgroundColor = 'var(--floating-bg)';
        surface.style.color = 'var(--floating-fg)';
        surface.style.boxShadow = 'var(--floating-shadow)';
      }
      preview.append(loupe, value);
      document.body.append(preview);
      let pointerInside = true;
      let pointerPosition: { clientX: number; clientY: number } | null = null;
      const positionPreview = (point: { clientX: number; clientY: number }) => {
        preview.style.left = `${point.clientX}px`;
        preview.style.top = `${point.clientY - LOUPE_SIZE / 2}px`;
      };
      const movePreview = (event: PointerEvent) => {
        pointerPosition = { clientX: event.clientX, clientY: event.clientY };
        positionPreview(pointerPosition);
      };
      const hidePreview = () => {
        pointerInside = false;
        preview.style.display = 'none';
      };
      const enter = () => {
        pointerInside = true;
      };
      canvas.addEventListener('pointerleave', hidePreview);
      canvas.addEventListener('pointerenter', enter);
      canvas.addEventListener('pointermove', movePreview, { passive: true });
      let active = true;
      let format = 0;
      let displayedColor: RGBA | null = null;
      const keydown = (event: KeyboardEvent) => {
        if (!active || (event.key !== 'Tab' && event.key !== 'Enter')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === 'Tab') {
          format = (format + (event.shiftKey ? 3 : 1)) % 4;
          if (displayedColor)
            value.textContent = formattedColor(displayedColor, format);
        } else if (pointerInside) {
          void handler.pickCurrentSample(event);
        }
      };
      window.addEventListener('keydown', keydown, true);
      const finish = () => {
        if (!active) return;
        active = false;
        preview.remove();
        canvas.removeEventListener('pointerleave', hidePreview);
        canvas.removeEventListener('pointerenter', enter);
        canvas.removeEventListener('pointermove', movePreview);
        window.removeEventListener('keydown', keydown, true);
        interactions.setMode(previousMode);
      };
      interactions.setMode('eyedropper');
      handler.activate(
        (color, sample) => {
          finish();
          session.onPick(color, {
            ...sample,
            formattedValue: formattedColor(color, format),
          });
        },
        () => {
          finish();
          session.onCancel();
        },
        (sampled) => {
          const sample = pointerInside ? sampled : null;
          preview.style.display = sample ? 'flex' : 'none';
          if (sample) {
            positionPreview(pointerPosition ?? sample);
            const region = sample.neighborhood;
            const sampledColor = rgbaToCss(sample.color);
            loupe.style.backgroundImage = region
              ? 'none'
              : `linear-gradient(${sampledColor}, ${sampledColor})`;
            if (region) {
              loupe.style.gridTemplateColumns = `repeat(7, ${LOUPE_PIXEL_SIZE}px)`;
              loupe.style.gridTemplateRows = `repeat(7, ${LOUPE_PIXEL_SIZE}px)`;
              const pixels = Array.from({ length: 49 }, (_, index) => {
                const pixel = document.createElement('span');
                pixel.style.width = `${LOUPE_PIXEL_SIZE}px`;
                pixel.style.height = `${LOUPE_PIXEL_SIZE}px`;
                const x = (index % 7) - 3 + region.centerX;
                const y = Math.floor(index / 7) - 3 + region.centerY;
                if (x >= 0 && y >= 0 && x < region.width && y < region.height) {
                  const offset = (y * region.width + x) * 4;
                  pixel.style.background = rgbaToCss({
                    r: region.pixels[offset]! / 255,
                    g: region.pixels[offset + 1]! / 255,
                    b: region.pixels[offset + 2]! / 255,
                    a: region.pixels[offset + 3]! / 255,
                  });
                }
                if (index === 24) {
                  pixel.style.outline = '1px solid white';
                  pixel.style.boxShadow = 'inset 0 0 0 1px black';
                  pixel.style.zIndex = '1';
                }
                return pixel;
              });
              loupe.replaceChildren(...pixels);
            } else {
              loupe.replaceChildren();
            }
            displayedColor = sample.color;
            value.textContent = formattedColor(sample.color, format);
          }
          session.onPreview?.(sample);
        },
      );
      return () => {
        if (active) handler.cancel();
      };
    },
    cancel: () => handler?.cancel(),
  };
}
