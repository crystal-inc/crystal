import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  connectPageTabWorkSurfaceGeometry,
  PageTabConnectedWorkSurfaceFrame,
  PageTabWorkSurfaceBridge,
  usePageTabWorkSurfaceCandidate,
} from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { ConnectedPageTabSurface } from '@/features/editor/templates/primary/page-tabs/ConnectedPageTabSurface';
import type { WorkSurfaceTopExtension } from '@/shared/app-shell';
import { tabViewportOverflow } from '@/features/editor/templates/primary/page-tabs/tabStripLayout';
import '../../../_setup/clientHost';

const disconnects: Array<() => void> = [];

afterEach(() => {
  for (const disconnect of disconnects.splice(0)) disconnect();
  document.body.replaceChildren();
});

async function settleLayout() {
  // Let the initial observer delivery, frame reconciliation and bounded font
  // settling finish before introducing the late sibling change.
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (let index = 0; index < 20; index += 1) {
    await new Promise(requestAnimationFrame);
  }
}

function mountTitlebar({ scrollable = false } = {}) {
  const shell = document.createElement('div');
  shell.style.width = '1000px';
  const titlebar = document.createElement('header');
  titlebar.dataset.editorCanvasTitlebar = '';
  titlebar.style.cssText = 'display:flex;height:42px;align-items:center';
  const workspace = document.createElement('div');
  workspace.style.cssText = 'display:flex;flex:none;align-items:center;gap:4px';
  const back = document.createElement('button');
  back.textContent = 'Back';
  back.style.width = '40px';
  workspace.append(back);
  const strip = document.createElement('div');
  strip.setAttribute('role', 'tablist');
  strip.style.cssText = 'display:flex;margin-left:24px;height:42px';
  const candidate = document.createElement('span');
  candidate.style.cssText = 'display:block;width:118px;height:42px;flex:none';
  candidate.textContent = 'Page 1';
  if (scrollable) {
    strip.className = 'editor-tab-viewport';
    strip.style.cssText += ';width:480px;overflow-x:auto';
    candidate.style.marginLeft = '220px';
    const rest = document.createElement('div');
    rest.style.cssText = 'width:350px;flex:none';
    strip.append(candidate, rest);
  } else {
    strip.append(candidate);
  }
  titlebar.append(workspace, strip);
  const frame = document.createElement('div');
  frame.style.cssText = 'width:100%;height:600px';
  shell.append(titlebar, frame);
  document.body.append(shell);

  let geometry: WorkSurfaceTopExtension | null = null;
  const bounds = candidate.getBoundingClientRect.bind(candidate);
  const measureCandidate = vi.spyOn(candidate, 'getBoundingClientRect');
  disconnects.push(
    connectPageTabWorkSurfaceGeometry(
      candidate,
      frame,
      (next) => {
        geometry = next;
      },
    ),
  );
  return {
    workspace,
    strip,
    candidate,
    measureCandidate,
    geometry: () => geometry,
    bounds: () => ({
      left:
        bounds().left -
        frame.getBoundingClientRect().left,
      width: bounds().width,
      frameWidth: frame.getBoundingClientRect().width,
    }),
  };
}

it('keeps the connected contour in place when activity appears and disappears inside the tab', async () => {
  const fixture = mountTitlebar();
  const content = document.createElement('span');
  content.dataset.pageTabContent = '';
  content.style.position = 'absolute';
  fixture.candidate.append(content);
  await settleLayout();
  fixture.measureCandidate.mockClear();
  const indicator = document.createElement('span');
  content.append(indicator);
  await settleLayout();
  indicator.remove();
  await settleLayout();
  expect(fixture.measureCandidate).not.toHaveBeenCalled();
});

describe('page-tab work-surface position tracking', () => {
  it('follows workspace crumbs that appear after the initial measurement settles', async () => {
    const fixture = mountTitlebar();
    await settleLayout();
    const before = fixture.bounds();
    expect(fixture.geometry()?.left).toBe(before.left);

    const crumbs = document.createElement('button');
    crumbs.textContent = "Default's / Untitled";
    crumbs.style.width = '135px';
    fixture.workspace.append(crumbs);
    const after = fixture.bounds();
    expect(after.left).toBeGreaterThan(before.left);
    expect(after.width).toBe(before.width);
    expect(after.frameWidth).toBe(before.frameWidth);

    await vi.waitFor(() => expect(fixture.geometry()?.left).toBe(after.left));
  });

  it('follows entering and leaving workspace rename without a tab or frame resize', async () => {
    const fixture = mountTitlebar();
    const crumbs = document.createElement('button');
    crumbs.textContent = 'Untitled';
    crumbs.style.width = '100px';
    fixture.workspace.append(crumbs);
    await settleLayout();
    const before = fixture.bounds();

    const input = document.createElement('input');
    input.setAttribute('aria-label', 'File name');
    input.value = 'A much longer workspace name';
    input.style.cssText = 'box-sizing:border-box;width:240px';
    crumbs.replaceWith(input);
    const editing = fixture.bounds();
    expect(editing.left).toBeGreaterThan(before.left);
    expect(editing.width).toBe(before.width);
    expect(editing.frameWidth).toBe(before.frameWidth);
    await vi.waitFor(() => expect(fixture.geometry()?.left).toBe(editing.left));
    await settleLayout();

    crumbs.textContent = input.value;
    crumbs.style.width = '200px';
    input.replaceWith(crumbs);
    const renamed = fixture.bounds();
    expect(renamed.left).not.toBe(editing.left);
    await vi.waitFor(() => expect(fixture.geometry()?.left).toBe(renamed.left));
  });

  it('keeps the contour aligned throughout a scroll without repeated idle measurements', async () => {
    const fixture = mountTitlebar({ scrollable: true });
    await settleLayout();
    fixture.measureCandidate.mockClear();

    const errors: number[] = [];
    fixture.strip.addEventListener('scroll', () => {
      const { fadeLeft, fadeRight } = tabViewportOverflow(fixture.strip, 480);
      fixture.strip.style.setProperty('--tab-strip-fade-left', fadeLeft + 'px');
      fixture.strip.style.setProperty(
        '--tab-strip-fade-right',
        fadeRight + 'px',
      );
      errors.push(
        Math.abs((fixture.geometry()?.left ?? 0) - fixture.bounds().left),
      );
    });

    for (const left of [5, 15, 30, 50, 70, 90, 70, 35, 10, 0]) {
      const scrolled = new Promise<void>((resolve) => {
        fixture.strip.addEventListener('scroll', () => resolve(), {
          once: true,
        });
      });
      fixture.strip.scrollLeft = left;
      await scrolled;
    }
    await settleLayout();

    // Report the raw values so the same run compares behavior and work.
    console.info('scroll contour', {
      maxErrorPx: Math.max(...errors),
      scrollEvents: errors.length,
      measurements: fixture.measureCandidate.mock.calls.length,
    });
    expect(Math.max(...errors)).toBeLessThan(1);
    expect(fixture.measureCandidate.mock.calls.length).toBeLessThanOrEqual(
      errors.length,
    );
  });

  it('follows the scrolling tab and keeps the canvas shadow when the tab scrolls away', async () => {
    const renderInactive = vi.fn();
    function Tab({ active }: { active: boolean }) {
      const { candidateRef, connected } =
        usePageTabWorkSurfaceCandidate(active);
      if (!active) renderInactive();
      return createElement(
        'span',
        {
          ref: candidateRef,
          'data-active-tab': active || undefined,
          style: { flex: '0 0 118px', height: 42, position: 'relative' },
        },
        connected ? createElement(ConnectedPageTabSurface) : null,
      );
    }

    const shell = document.createElement('div');
    shell.style.cssText = 'width:1000px;height:660px;position:relative';
    document.body.append(shell);
    const root = createRoot(shell);
    disconnects.push(() => root.unmount());
    const bridgeProps = {
      canvasColor: '#fff',
      children: [
        createElement(
          'div',
          {
            key: 'strip',
            className: 'editor-tab-viewport',
            style: {
              display: 'flex',
              overflowX: 'auto',
              width: 480,
              marginLeft: 100,
            },
          },
          Array.from({ length: 80 }, (_, index) =>
            createElement(Tab, { key: index, active: index === 1 }),
          ),
        ),
        createElement(PageTabConnectedWorkSurfaceFrame, {
          key: 'frame',
          leftInset: 6,
          style: { height: 600 },
        }),
      ],
    };
    root.render(createElement(PageTabWorkSurfaceBridge, bridgeProps));
    await vi.waitFor(() =>
      expect(shell.querySelector('[data-page-tab-contour]')).not.toBeNull(),
    );
    const frameShadow = shell.querySelector<HTMLElement>(
      '[data-work-surface-frame-shadow]',
    )!;
    const viewport = shell.querySelector<HTMLElement>('.editor-tab-viewport')!;
    const activeTab = viewport.querySelector('[data-active-tab]')!;
    const findTabShadow = () =>
      activeTab.querySelector('[data-page-tab-contour]');
    await settleLayout();
    renderInactive.mockClear();

    const tabShadow = findTabShadow()!;
    const initialShadowLeft = tabShadow.getBoundingClientRect().left;
    const initialTabLeft = activeTab.getBoundingClientRect().left;
    const frameLeft = frameShadow.getBoundingClientRect().left;
    const cancelScrollHandlers = (event: Event) =>
      event.stopImmediatePropagation();
    viewport.addEventListener('scroll', cancelScrollHandlers, {
      capture: true,
    });
    try {
      // The scrolling layer can advance before any main-thread scroll event.
      for (const left of [22, 56, 130]) {
        viewport.scrollLeft = left;
        await new Promise(requestAnimationFrame);
        expect(activeTab.getBoundingClientRect().left - initialTabLeft).toBe(
          -left,
        );
        expect(tabShadow.getBoundingClientRect().left - initialShadowLeft).toBe(
          -left,
        );
        expect(frameShadow.getBoundingClientRect().left).toBe(frameLeft);
      }
    } finally {
      viewport.removeEventListener('scroll', cancelScrollHandlers, {
        capture: true,
      });
    }
    expect(renderInactive).not.toHaveBeenCalled();

    viewport.scrollLeft = 350;
    await vi.waitFor(() => expect(findTabShadow()).toBeNull());
    expect(activeTab.getBoundingClientRect().right).toBeLessThan(
      viewport.getBoundingClientRect().left,
    );
    expect(frameShadow.style.boxShadow).toBe('var(--app-contour-shadow)');
    expect(frameShadow.isConnected).toBe(true);

    viewport.scrollLeft = 0;
    await vi.waitFor(() => expect(findTabShadow()).not.toBeNull());
  });

  it('stops measuring once titlebar layout settles and when disconnected', async () => {
    const fixture = mountTitlebar();
    await settleLayout();
    fixture.measureCandidate.mockClear();
    await settleLayout();
    expect(fixture.measureCandidate).not.toHaveBeenCalled();

    disconnects.pop()?.();
    fixture.workspace.append(document.createTextNode('Late workspace name'));
    await settleLayout();
    expect(fixture.measureCandidate).not.toHaveBeenCalled();
  });
});
