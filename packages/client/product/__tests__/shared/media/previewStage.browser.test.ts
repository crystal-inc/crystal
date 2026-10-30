import { expect, it, vi } from 'vitest';
import { createPreviewStage } from '@/shared/file-preview/previewStage';

const painted = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

it('keeps document layout and the pointer anchor stable through zoom bursts, fit and teardown', async () => {
  const viewport = document.createElement('div');
  const extent = document.createElement('div');
  const content = document.createElement('div');
  const marker = document.createElement('div');
  viewport.style.cssText =
    'position:fixed;left:20px;top:20px;width:400px;height:300px;overflow:auto;scrollbar-gutter:stable';
  extent.style.cssText = 'position:relative;overflow:clip';
  content.style.cssText = 'position:absolute;transform-origin:0 0';
  marker.style.cssText =
    'position:absolute;left:170px;top:500px;width:20px;height:20px';
  const page = document.createElement('div');
  page.style.height = '1600px';
  content.append(page, marker);
  extent.append(content);
  viewport.append(extent);
  document.body.append(viewport);
  const fitChange = vi.fn();
  const stage = createPreviewStage(
    viewport,
    extent,
    content,
    'pages',
    fitChange,
  );
  try {
    await painted();
    viewport.scrollTop = 400;
    const logicalWidth = content.offsetWidth;
    const logicalHeight = content.offsetHeight;
    const before = marker.getBoundingClientRect();
    const anchor = {
      clientX: before.left + before.width / 2,
      clientY: before.top + before.height / 2,
    };
    for (let index = 0; index < 6; index++)
      viewport.dispatchEvent(
        new WheelEvent('wheel', {
          ...anchor,
          deltaY: -25,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    await painted();
    const after = marker.getBoundingClientRect();
    // WebKit rounds both WheelEvent coordinates and scroll offsets to CSS pixels.
    expect(
      Math.abs(after.left + after.width / 2 - anchor.clientX),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(after.top + after.height / 2 - anchor.clientY),
    ).toBeLessThanOrEqual(1);
    expect(after.width / before.width).toBeCloseTo(Math.exp(0.3), 3);
    expect(content.offsetWidth).toBe(logicalWidth);
    expect(content.offsetHeight).toBe(logicalHeight);
    expect(fitChange.mock.calls).toEqual([[false]]);
    stage.fit();
    await painted();
    expect(marker.getBoundingClientRect().width).toBeCloseTo(before.width, 3);
    expect(fitChange.mock.calls).toEqual([[false], [true]]);
    stage.zoomBy(0.25);
    await painted();
    expect(extent.offsetWidth).toBe(viewport.clientWidth);
    expect(viewport.scrollWidth).toBe(viewport.clientWidth);
    stage.dispose();
    const transform = content.style.transform;
    viewport.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -200, ctrlKey: true }),
    );
    await painted();
    expect(content.style.transform).toBe(transform);
  } finally {
    stage.dispose();
    viewport.remove();
  }
});

it('fits a wide fixed page on a narrow viewport without changing its layout', async () => {
  const viewport = document.createElement('div');
  const extent = document.createElement('div');
  const content = document.createElement('div');
  const page = document.createElement('div');
  viewport.style.cssText =
    'width:320px;height:300px;overflow:auto;scrollbar-gutter:stable';
  extent.style.cssText = 'position:relative;overflow:clip';
  content.style.cssText =
    'position:absolute;overflow:hidden;transform-origin:0 0';
  page.style.cssText = 'width:800px;height:1000px';
  content.append(page);
  extent.append(content);
  viewport.append(extent);
  document.body.append(viewport);
  const stage = createPreviewStage(
    viewport,
    extent,
    content,
    'pages',
    () => {},
  );
  try {
    await painted();
    expect(page.offsetWidth).toBe(800);
    expect(page.getBoundingClientRect().width).toBeCloseTo(
      viewport.clientWidth,
      0,
    );
    stage.zoomBy(2);
    await painted();
    expect(page.offsetWidth).toBe(800);
    expect(page.getBoundingClientRect().width).toBeCloseTo(
      viewport.clientWidth * 2,
      0,
    );
  } finally {
    stage.dispose();
    viewport.remove();
  }
});

it('centers short previews vertically after zooming out without changing layout', async () => {
  const viewport = document.createElement('div');
  const extent = document.createElement('div');
  const content = document.createElement('div');
  viewport.style.cssText = 'width:400px;height:300px;overflow:auto';
  extent.style.cssText = 'position:relative;overflow:clip';
  content.style.cssText = 'position:absolute;transform-origin:0 0';
  extent.append(content);
  viewport.append(extent);
  document.body.append(viewport);
  const stage = createPreviewStage(
    viewport,
    extent,
    content,
    'viewport',
    () => {},
  );
  try {
    await painted();
    stage.zoomBy(0.5);
    await painted();
    const outer = viewport.getBoundingClientRect();
    const inner = content.getBoundingClientRect();
    expect(inner.height).toBe(150);
    expect(inner.top - outer.top).toBeCloseTo(
      (outer.height - inner.height) / 2,
      0,
    );
    expect(content.offsetHeight).toBe(300);
    stage.fit();
    await painted();
    expect(content.getBoundingClientRect().top).toBeCloseTo(outer.top, 0);
  } finally {
    stage.dispose();
    viewport.remove();
  }
});

it('keeps a scrollable preview full height when zoomed out', async () => {
  const viewport = document.createElement('div');
  const extent = document.createElement('div');
  const content = document.createElement('div');
  const scrollport = document.createElement('div');
  const page = document.createElement('div');
  const scrollbars = document.createElement('style');
  scrollbars.textContent =
    '[data-stage-scroll-test]::-webkit-scrollbar { width: 16px; height: 16px; }';
  viewport.setAttribute('data-stage-scroll-test', '');
  document.head.append(scrollbars);
  viewport.style.cssText =
    'width:400px;height:300px;overflow:auto;scrollbar-gutter:stable';
  extent.style.cssText = 'position:relative;overflow:clip';
  content.style.cssText = 'position:absolute;transform-origin:0 0';
  scrollport.style.cssText = 'height:100%;overflow:auto;overflow-anchor:none';
  page.style.cssText = 'height:2000px';
  scrollport.append(page);
  content.append(scrollport);
  extent.append(content);
  viewport.append(extent);
  document.body.append(viewport);
  const stage = createPreviewStage(
    viewport,
    extent,
    content,
    'scroll-viewport',
    () => {},
    () => scrollport,
  );
  try {
    await painted();
    scrollport.scrollTop = 600;
    stage.zoomBy(0.5);
    await painted();
    expect(scrollport.getBoundingClientRect().height).toBeCloseTo(
      viewport.clientHeight,
      0,
    );
    expect(page.offsetHeight).toBe(2000);
    expect(scrollport.scrollTop).toBeCloseTo(450, 0);
    stage.fit();
    await painted();
    expect(scrollport.scrollTop).toBeCloseTo(600, 0);
    stage.zoomBy(2);
    await painted();
    expect(scrollport.getBoundingClientRect().height).toBeCloseTo(
      viewport.clientHeight,
      0,
    );
    expect(viewport.scrollTop).toBe(0);
  } finally {
    stage.dispose();
    viewport.remove();
    scrollbars.remove();
  }
});
