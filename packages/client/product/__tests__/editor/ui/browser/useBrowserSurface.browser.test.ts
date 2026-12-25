import { cleanup, render } from '@testing-library/react';
import { createElement, type CSSProperties } from 'react';
import { afterEach, expect, it } from 'vitest';
import { useBrowserSurface } from '@/features/editor/ui/editor/components/browser/useBrowserSurface';
import { fakeBrowserSession } from '../../../_browserHostFixture';

afterEach(cleanup);

const CONTAINER: CSSProperties = {
  position: 'fixed',
  left: 100,
  top: 50,
  width: 600,
  height: 400,
  borderRadius: 12,
};

function Page({
  session,
  style,
}: {
  session: ReturnType<typeof fakeBrowserSession>['session'];
  style: CSSProperties;
}) {
  return createElement('div', {
    ref: useBrowserSurface(session),
    style: { position: 'absolute', ...style },
  });
}

/** Shows a loaded page in the container, `style` saying how much of it the page takes. */
function showPage(style: CSSProperties, overlay?: CSSProperties) {
  const page = fakeBrowserSession({ id: 'page' });
  page.publish({ url: 'https://example.test/' });
  render(
    createElement(
      'div',
      null,
      createElement(
        'div',
        { 'data-work-surface-frame-surface': '', style: CONTAINER },
        createElement(Page, { session: page.session, style }),
      ),
      overlay
        ? createElement('div', {
            role: 'menu',
            style: { position: 'fixed', ...overlay },
          })
        : null,
    ),
  );
  return page.session.updateView.mock.lastCall!;
}

it('rounds the page only at the corners of the container it reaches', () => {
  const [whole, visible] = showPage({ inset: '36px 0 0 0' });
  expect(visible).toBe(true);
  expect(whole).toEqual({
    x: 100,
    y: 86,
    width: 600,
    height: 364,
    bottomCorners: [12, 12],
  });
  cleanup();
  // The chat stands at the right, so only the left corner is the container's.
  expect(showPage({ inset: '36px 200px 0 0' })[0].bottomCorners).toEqual([
    12, 0,
  ]);
  cleanup();
  expect(showPage({ inset: '36px 0 40px 0' })[0].bottomCorners).toEqual([0, 0]);
});

it('cuts a hole where an open menu covers the page, and none where it does not', () => {
  const menu = { left: 120, top: 100, width: 160, height: 80, borderRadius: 8 };
  expect(showPage({ inset: 0 }, menu)[2]).toEqual([
    {
      kind: 'cutout',
      interactive: true,
      x: 120,
      y: 100,
      width: 160,
      height: 80,
      radius: 8,
    },
  ]);
  cleanup();
  expect(showPage({ inset: 0 }, { ...menu, left: 720 })[2]).toEqual([]);
});
