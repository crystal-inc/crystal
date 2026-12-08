import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { cdp, page, userEvent } from '@vitest/browser/context';
import '@vitest/browser/providers/playwright';
import { expect, it } from 'vitest';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import videoUrl from './fixtures/clip.webm?url';
import { FilePreview } from '@/shared/file-preview/FilePreview';
import { browserOverlayRegions } from '@/features/editor/ui/editor/components/browserOverlayRegions';

it('fits and zooms original media, controls real video playback, and keeps the overlay full screen', async () => {
  await page.viewport(1280, 900);
  const sources: Record<string, string> = {
    tailwindcss: tailwindCss,
    './theme.css': themeCss,
    './preflight.css': preflightCss,
    './utilities.css': utilitiesCss,
  };
  const compiler = await compile(appCss, {
    loadStylesheet: async (id) => {
      const content = sources[id];
      if (!content) throw new Error(`Unexpected stylesheet ${id}`);
      return { path: id, base: '', content };
    },
  });
  const styles = document.createElement('style');
  document.head.append(styles);
  const style = () => {
    styles.textContent = compiler.build(
      [...document.querySelectorAll('[class]')].flatMap((element) => [
        ...element.classList,
      ]),
    );
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const show = (width: number, height: number) => {
    const fixture = document.createElement('canvas');
    fixture.width = width;
    fixture.height = height;
    const context = fixture.getContext('2d')!;
    context.fillStyle = 'red';
    context.fillRect(0, 0, width, height);
    const src = fixture.toDataURL('image/png');
    flushSync(() =>
      root.render(createElement(FilePreview, { src, alt: 'Test image' })),
    );
    style();
  };
  const image = () =>
    document.querySelector<HTMLImageElement>('[role="dialog"] img')!;
  const browserRegions = () =>
    browserOverlayRegions(new DOMRect(0, 0, 1280, 900), () => {});
  try {
    show(1600, 900);
    await page.getByRole('button', { name: 'Open image: Test image' }).click();
    style();
    await expect.poll(() => image().naturalWidth).toBe(1600);
    const fitted = image().getBoundingClientRect();
    const viewport = document.querySelector<HTMLElement>(
      '[aria-label="Image viewport"]',
    )!;
    expect(fitted.width).toBeLessThanOrEqual(viewport.clientWidth);
    expect(fitted.height).toBeLessThanOrEqual(viewport.clientHeight);
    expect(fitted.width / fitted.height).toBeCloseTo(16 / 9, 3);
    const backdrop = document.querySelector<HTMLElement>(
      '[data-dialog-backdrop]',
    )!;
    expect(backdrop.getBoundingClientRect().width).toBe(1280);
    expect(backdrop.getBoundingClientRect().height).toBe(900);
    const color = document.createElement('canvas').getContext('2d')!;
    color.fillStyle = getComputedStyle(backdrop).backgroundColor;
    color.fillRect(0, 0, 1, 1);
    expect([...color.getImageData(0, 0, 1, 1).data]).toEqual([0, 0, 0, 204]);
    expect(browserRegions()).toEqual([
      expect.objectContaining({ kind: 'backdrop', interactive: true }),
      expect.objectContaining({ kind: 'cutout', height: expect.any(Number) }),
      expect.objectContaining({ kind: 'cutout', width: fitted.width }),
    ]);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    expect(image().getBoundingClientRect().width).toBeGreaterThan(fitted.width);
    expect(browserRegions()).toContainEqual(
      expect.objectContaining({
        kind: 'cutout',
        width: viewport.getBoundingClientRect().width,
        height: viewport.getBoundingClientRect().height,
      }),
    );
    expect(
      image().getBoundingClientRect().width /
        image().getBoundingClientRect().height,
    ).toBeCloseTo(16 / 9, 3);
    const beforeScroll = image().getBoundingClientRect();
    viewport.dispatchEvent(
      new WheelEvent('wheel', {
        deltaX: 24,
        deltaY: 16,
        clientX: 640,
        clientY: 450,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect
      .poll(() => image().getBoundingClientRect().top)
      .toBeCloseTo(beforeScroll.top - 16, 2);
    expect(image().getBoundingClientRect().left).toBeCloseTo(
      beforeScroll.left - 24,
      2,
    );
    expect(image().getBoundingClientRect().width).toBeCloseTo(
      beforeScroll.width,
      2,
    );
    const zoomed = image().getBoundingClientRect();
    const mouse = cdp();
    const center = { x: 640, y: 450 };
    await mouse.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      ...center,
      button: 'left',
      clickCount: 1,
    });
    await mouse.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: center.x + 80,
      y: center.y,
      button: 'left',
      buttons: 1,
    });
    await mouse.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: center.x + 80,
      y: center.y,
      button: 'left',
      clickCount: 1,
    });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(image().getBoundingClientRect().left).toBeGreaterThan(zoomed.left);
    await page.getByRole('button', { name: 'Fit image', exact: true }).click();
    expect(image().getBoundingClientRect().width).toBeCloseTo(fitted.width, 2);
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    expect(image().getBoundingClientRect().width).toBeLessThan(fitted.width);
    const wheel = new WheelEvent('wheel', {
      deltaY: -200,
      ctrlKey: true,
      clientX: 640,
      clientY: 450,
      bubbles: true,
      cancelable: true,
    });
    viewport.dispatchEvent(wheel);
    await expect
      .poll(() => image().getBoundingClientRect().width)
      .toBeGreaterThan(fitted.width);
    expect(wheel.defaultPrevented).toBe(true);
    await page.getByRole('button', { name: 'Close image preview' }).click();
    expect(browserRegions()).toEqual([]);
    show(80, 40);
    await page.getByRole('button', { name: 'Open image: Test image' }).click();
    style();
    await expect.poll(() => image().naturalWidth).toBe(80);
    expect(image().getBoundingClientRect().width).toBe(80);
    expect(image().getBoundingClientRect().height).toBe(40);
    expect(browserRegions()).toContainEqual(
      expect.objectContaining({ kind: 'cutout', width: 80, height: 40 }),
    );
    document.querySelector('[aria-label="Image viewport"]')!.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: 100,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(image().getBoundingClientRect().width).toBe(80);
    expect(image().getBoundingClientRect().height).toBe(40);
    await page.getByRole('button', { name: 'Close image preview' }).click();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    flushSync(() =>
      root.render(
        createElement(FilePreview, {
          kind: 'video',
          posterUrl:
            'data:image/svg+xml,' +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="100%" height="100%" fill="red"/></svg>',
            ),
          src: videoUrl,
          alt: 'Test clip',
        }),
      ),
    );
    style();
    expect(document.querySelector('video')).toBeNull();
    expect(
      performance
        .getEntriesByType('resource')
        .some((entry) => entry.name.endsWith(videoUrl)),
    ).toBe(false);
    const trigger = page.getByRole('button', { name: 'Open video: Test clip' });
    await trigger.click();
    style();
    const video = document.querySelector<HTMLVideoElement>(
      '[role="dialog"] video',
    )!;
    await expect.poll(() => video.duration).toBeCloseTo(3, 1);
    expect(video.controls).toBe(false);
    expect(video.poster.startsWith('data:image/svg+xml,')).toBe(true);
    expect(video.paused).toBe(true);
    expect(video.currentTime).toBe(0);
    expect(video.videoWidth / video.videoHeight).toBeCloseTo(16 / 9, 2);
    const videoBounds = video.getBoundingClientRect();
    expect(videoBounds.width).toBe(160);
    expect(videoBounds.height).toBe(90);
    await expect
      .poll(() => document.activeElement?.getAttribute('aria-label'))
      .toBe('Video viewport');
    await userEvent.keyboard(' ');
    await expect.poll(() => video.paused).toBe(false);
    expect(
      getComputedStyle(document.querySelector('[aria-label="Video viewport"]')!)
        .outlineStyle,
    ).toBe('none');
    await userEvent.keyboard(' ');
    await expect.poll(() => video.paused).toBe(true);
    await userEvent.click(video);
    await expect.poll(() => video.currentTime).toBeGreaterThan(0);
    expect(video.getBoundingClientRect().width).toBeCloseTo(
      videoBounds.width,
      2,
    );
    expect(video.getBoundingClientRect().height).toBeCloseTo(
      videoBounds.height,
      2,
    );
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    expect(video.paused).toBe(true);
    const slider = document.querySelector<HTMLInputElement>(
      '[aria-label="Video position"]',
    )!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(slider, '1.5');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await expect.poll(() => video.currentTime).toBeCloseTo(1.5, 1);
    await page.getByRole('button', { name: 'Mute', exact: true }).click();
    expect(video.muted).toBe(true);
    await page.getByRole('button', { name: 'Unmute', exact: true }).click();
    expect(video.muted).toBe(false);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    expect(video.getBoundingClientRect().width).toBeGreaterThan(
      videoBounds.width,
    );
    expect(
      video.getBoundingClientRect().width /
        video.getBoundingClientRect().height,
    ).toBeCloseTo(16 / 9, 2);
    await page.getByRole('button', { name: 'Fit video', exact: true }).click();
    expect(video.getBoundingClientRect().width).toBe(videoBounds.width);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => video.paused).toBe(false);
    await page.viewport(360, 640);
    const controls = document
      .querySelector<HTMLElement>('[aria-label="Video playback controls"]')!
      .getBoundingClientRect();
    expect(controls.width).toBeGreaterThan(240);
    expect(controls.left).toBeGreaterThanOrEqual(0);
    expect(controls.right).toBeLessThanOrEqual(360);
    expect(controls.bottom).toBeLessThanOrEqual(640);
    await page.getByRole('button', { name: 'Close video preview' }).click();
    expect(video.paused).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await expect
      .poll(() => document.activeElement?.getAttribute('aria-label'))
      .toBe('Open video: Test clip');
  } finally {
    root.unmount();
    host.remove();
    styles.remove();
  }
});

it('decodes the current first frame without a poster while staying paused at zero', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        createElement(FilePreview, {
          kind: 'video',
          src: videoUrl,
          alt: 'No poster clip',
        }),
      ),
    );
    await page
      .getByRole('button', { name: 'Open video: No poster clip' })
      .click();
    const video = document.querySelector<HTMLVideoElement>(
      '[role="dialog"] video',
    )!;
    await expect.poll(() => video.readyState).toBeGreaterThanOrEqual(2);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(video, 0, 0);
    const [red, green, blue, alpha] = context.getImageData(80, 45, 1, 1).data;
    expect(red).toBeGreaterThan(150);
    expect(green).toBeGreaterThan(50);
    expect(blue).toBeLessThan(10);
    expect(alpha).toBe(255);
    expect(video.paused).toBe(true);
    expect(video.currentTime).toBe(0);
  } finally {
    root.unmount();
    host.remove();
  }
});

it.each([
  { width: 480, height: 270 },
  { width: 90, height: 160 },
])(
  'keeps the fitted movie size before and after Play with a $width × $height poster',
  async ({ width, height }) => {
    await page.viewport(400, 300);
    const sources: Record<string, string> = {
      tailwindcss: tailwindCss,
      './theme.css': themeCss,
      './preflight.css': preflightCss,
      './utilities.css': utilitiesCss,
    };
    const compiler = await compile(appCss, {
      loadStylesheet: async (id) => ({
        path: id,
        base: '',
        content: sources[id],
      }),
    });
    const style = document.createElement('style');
    document.head.append(style);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const buildStyles = () => {
      style.textContent = compiler.build(
        [...document.querySelectorAll('[class]')].flatMap((node) => [
          ...node.classList,
        ]),
      );
    };
    try {
      flushSync(() =>
        root.render(
          createElement(FilePreview, {
            kind: 'video',
            src: videoUrl,
            alt: 'Poster dimensions',
            posterUrl:
              'data:image/svg+xml,' +
              encodeURIComponent(
                `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="red"/></svg>`,
              ),
          }),
        ),
      );
      buildStyles();
      await page
        .getByRole('button', { name: 'Open video: Poster dimensions' })
        .click();
      buildStyles();
      const video = document.querySelector<HTMLVideoElement>(
        '[role="dialog"] video',
      )!;
      const viewport = document.querySelector<HTMLElement>(
        '[aria-label="Video viewport"]',
      )!;
      await expect.poll(() => video.readyState).toBeGreaterThanOrEqual(2);
      const bounds = () => video.getBoundingClientRect();
      // The viewport's ResizeObserver refits the movie one frame after a
      // layout change, e.g. the stylesheet built after the dialog opened.
      const assertFit = async () => {
        const scale = Math.min(
          1,
          viewport.clientWidth / video.videoWidth,
          viewport.clientHeight / video.videoHeight,
        );
        await expect
          .poll(() => bounds().width)
          .toBeCloseTo(video.videoWidth * scale, 1);
        await expect
          .poll(() => bounds().height)
          .toBeCloseTo(video.videoHeight * scale, 1);
      };
      await assertFit();
      const initial = bounds();
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await expect.poll(() => video.currentTime).toBeGreaterThan(0);
      expect(bounds().width).toBeCloseTo(initial.width, 2);
      expect(bounds().height).toBeCloseTo(initial.height, 2);
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      await page.viewport(240, 220);
      await expect.poll(() => bounds().height).toBeLessThan(initial.height);
      await assertFit();
      await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
      await page
        .getByRole('button', { name: 'Fit video', exact: true })
        .click();
      await assertFit();
    } finally {
      flushSync(() => root.unmount());
      host.remove();
      style.remove();
      await page.viewport(1280, 900);
    }
  },
);
