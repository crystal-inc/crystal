'use client';

import Link from 'next/link';
import { useCallback, useState, type JSX } from 'react';

const LEGAL_LINKS = [
  { href: '/terms', label: 'terms' },
  { href: '/privacy', label: 'privacy' },
] as const;

const BRAND_COLOR = [253, 196, 204] as const;
const MIN_COLOR_SIGNAL = 18;
const MAX_COLOR_SIGNAL = 48;
const FRAME_INTERVAL_MS = 50;
const UNDERLINE_TRANSITION_MS = 180;
const MAX_PIXEL_RATIO = 2;

function smoothstep(edgeStart: number, edgeEnd: number, value: number): number {
  const position = Math.min(
    1,
    Math.max(0, (value - edgeStart) / (edgeEnd - edgeStart)),
  );
  return position * position * (3 - 2 * position);
}

function whiteMix(red: number, green: number, blue: number): number {
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
  const colorSignal = 255 - luminance + chroma * 0.5;

  return smoothstep(MIN_COLOR_SIGNAL, MAX_COLOR_SIGNAL, colorSignal);
}

function drawAdaptiveText(
  source: HTMLCanvasElement,
  link: HTMLAnchorElement,
  output: HTMLCanvasElement,
  label: string,
  underlineProgress: number,
): boolean {
  const sourceRect = source.getBoundingClientRect();
  const linkRect = link.getBoundingClientRect();
  if (
    sourceRect.width === 0 ||
    sourceRect.height === 0 ||
    linkRect.width === 0 ||
    linkRect.height === 0
  ) {
    return false;
  }

  const pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
  const width = Math.max(1, Math.ceil(linkRect.width * pixelRatio));
  const height = Math.max(1, Math.ceil(linkRect.height * pixelRatio));
  if (output.width !== width || output.height !== height) {
    output.width = width;
    output.height = height;
  }

  const context = output.getContext('2d', { willReadFrequently: true });
  if (context === null) return false;

  const sourceX =
    ((linkRect.left - sourceRect.left) / sourceRect.width) * source.width;
  const sourceY =
    ((linkRect.top - sourceRect.top) / sourceRect.height) * source.height;
  const sourceWidth = (linkRect.width / sourceRect.width) * source.width;
  const sourceHeight = (linkRect.height / sourceRect.height) * source.height;

  context.clearRect(0, 0, width, height);
  context.drawImage(
    source,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    width,
    height,
  );
  const backdrop = context.getImageData(0, 0, width, height);

  context.clearRect(0, 0, width, height);
  const style = window.getComputedStyle(link);
  const fontSize = Number.parseFloat(style.fontSize) * pixelRatio;
  context.font = `${style.fontStyle} ${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
  context.fillStyle = 'white';
  context.textBaseline = 'alphabetic';
  const metrics = context.measureText(label);
  const textX = (width - metrics.width) / 2;
  const textY =
    (height +
      metrics.actualBoundingBoxAscent -
      metrics.actualBoundingBoxDescent) /
    2;
  context.fillText(label, textX, textY);
  if (underlineProgress > 0) {
    const underlineHeight = Math.max(1, Math.round(pixelRatio));
    const underlineY = height - underlineHeight;
    context.fillRect(
      textX,
      underlineY,
      metrics.width * underlineProgress,
      underlineHeight,
    );
  }
  const mask = context.getImageData(0, 0, width, height);
  const result = context.createImageData(width, height);

  for (let index = 0; index < result.data.length; index += 4) {
    const mix = whiteMix(
      backdrop.data[index] ?? 255,
      backdrop.data[index + 1] ?? 255,
      backdrop.data[index + 2] ?? 255,
    );

    result.data[index] = BRAND_COLOR[0] + (255 - BRAND_COLOR[0]) * mix;
    result.data[index + 1] = BRAND_COLOR[1] + (255 - BRAND_COLOR[1]) * mix;
    result.data[index + 2] = BRAND_COLOR[2] + (255 - BRAND_COLOR[2]) * mix;
    result.data[index + 3] = mask.data[index + 3] ?? 0;
  }

  context.putImageData(result, 0, 0);
  return true;
}

export function LegalLinks(): JSX.Element {
  const [isCanvasReady, setIsCanvasReady] = useState(false);

  const renderAdaptiveText = useCallback((navigation: HTMLElement | null) => {
    if (navigation === null) return undefined;

    const links = Array.from(navigation.querySelectorAll('a'));
    const canvases = Array.from(navigation.querySelectorAll('canvas'));
    let animationFrameId = 0;
    let lastFrameAt = 0;
    let hasRendered = false;
    const underlineProgress = new Map<HTMLAnchorElement, number>();

    const render = (now: number): void => {
      if (now - lastFrameAt >= FRAME_INTERVAL_MS) {
        const elapsed = lastFrameAt === 0 ? 0 : now - lastFrameAt;
        const source =
          navigation.ownerDocument.querySelector<HTMLCanvasElement>(
            '[data-hero-field] canvas',
          );

        if (source !== null && source.width > 0 && source.height > 0) {
          const rendered = LEGAL_LINKS.every(({ label }, index) => {
            const link = links[index];
            const canvas = canvases[index];
            if (link === undefined) return false;

            const currentProgress = underlineProgress.get(link) ?? 0;
            const targetProgress = link.matches(':hover, :focus-visible')
              ? 1
              : 0;
            const progressStep = elapsed / UNDERLINE_TRANSITION_MS;
            const nextProgress =
              targetProgress > currentProgress
                ? Math.min(targetProgress, currentProgress + progressStep)
                : Math.max(targetProgress, currentProgress - progressStep);
            underlineProgress.set(link, nextProgress);

            return (
              canvas !== undefined &&
              drawAdaptiveText(source, link, canvas, label, nextProgress)
            );
          });

          if (rendered && !hasRendered) {
            hasRendered = true;
            setIsCanvasReady(true);
          }
        }

        lastFrameAt = now;
      }

      animationFrameId = window.requestAnimationFrame(render);
    };

    animationFrameId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(animationFrameId);
  }, []);

  return (
    <nav
      aria-label='Legal'
      className='absolute right-(--panel-inline-inset) bottom-4 z-30 flex gap-3 text-sm opacity-80'
      ref={renderAdaptiveText}
    >
      {LEGAL_LINKS.map(({ href, label }) => (
        <Link
          className='relative block'
          href={href}
          key={href}
          prefetch={false}
        >
          <span
            className={isCanvasReady ? 'text-transparent' : 'text-[#fdc4cc]'}
          >
            {label}
          </span>
          <canvas
            aria-hidden='true'
            className={`pointer-events-none absolute inset-0 size-full ${isCanvasReady ? 'opacity-100' : 'opacity-0'}`}
          />
        </Link>
      ))}
    </nav>
  );
}
