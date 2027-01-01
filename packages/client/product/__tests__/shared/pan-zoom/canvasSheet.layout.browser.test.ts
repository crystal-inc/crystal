import '@/styles/index.css';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { SettingsGroup } from '@/features/settings/components/SettingsGroup';
import { CanvasScrollList } from '@/shared/pan-zoom/CanvasScrollList';
import { useCanvasPanZoom } from '@/shared/pan-zoom/useCanvasPanZoom';
import { applyUtilities } from '../../_setup/applyBrowserUtilities';

const LIMITS = { minScale: 0.5, maxScale: 8, travel: 10 };
const LIST_HEIGHT = 'max-h-[min(200px,40dvh)]';

type Content = Readonly<{ rows: number; error?: boolean; card?: boolean }>;

const rows = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    h(
      'button',
      { key: index, 'data-at': `row ${index}`, className: 'h-11 shrink-0' },
      `App ${index}`,
    ),
  );

/** A step: a title, a list that may scroll (on a card, or on its own), an error line, a button. */
function step(content: Content, list: ReactNode) {
  const more = h('button', { 'data-at': 'more', className: 'h-11' }, 'Add');
  return [
    h('h1', { key: 'title', 'data-at': 'title', className: 'text-xl' }, 'Step'),
    content.card
      ? h(
          'div',
          { key: 'list', className: 'w-full' },
          h(SettingsGroup, { onCanvas: true, children: [list, more] }),
        )
      : list,
    content.error
      ? h('p', { key: 'error', 'data-at': 'error', role: 'alert' }, 'Failed')
      : null,
    h('button', { key: 'next', 'data-at': 'next', className: 'h-9' }, 'Next'),
  ];
}

const SURFACE =
  'absolute inset-0 flex items-center justify-center overflow-hidden';
const SHEET = 'flex w-[360px] flex-col items-center gap-9';

function Canvas(content: Content) {
  const { surfaceProps, contentProps, view } = useCanvasPanZoom(LIMITS);
  const list = h(CanvasScrollList, {
    key: 'list',
    'aria-label': 'Apps',
    role: 'group',
    className: `${LIST_HEIGHT} w-full`,
    contentClassName: 'flex flex-col gap-2 p-1',
    children: rows(content.rows),
  });
  return h(
    'div',
    { ...surfaceProps, className: SURFACE, 'data-testid': 'canvas' },
    h('output', { hidden: true }, JSON.stringify(view)),
    h('section', { ...contentProps, className: SHEET }, step(content, list)),
  );
}

/** The same content as one sheet scaled from outside: where everything has to be. */
function Whole({ view, ...content }: Content & { view: View }) {
  const list = h(
    'div',
    {
      key: 'list',
      className: `${LIST_HEIGHT} flex w-full flex-col gap-2 overflow-y-auto p-1`,
    },
    rows(content.rows),
  );
  return h(
    'div',
    { className: SURFACE, style: { visibility: 'hidden' }, inert: true },
    h(
      'section',
      {
        className: SHEET,
        style: {
          transform: `translate(${view.offset.x}px, ${view.offset.y}px) scale(${view.scale})`,
        },
      },
      step(content, list),
    ),
  );
}

type View = { scale: number; offset: { x: number; y: number } };
let shown: ReturnType<typeof render>;
let whole: ReturnType<typeof render>;

async function show(content: Content) {
  shown = render(h(Canvas, content));
  await applyUtilities();
  await settled();
}
const canvas = () => shown.getByTestId('canvas');
const scroller = () => shown.getByRole('group', { name: 'Apps' });
const view = (): View =>
  JSON.parse(shown.container.querySelector('output')!.textContent!);
const settled = () =>
  act(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );
/** Zooms about a client point, as a pinch does. */
async function zoomTo(scale: number, clientX = 431, clientY = 222) {
  const deltaY = -Math.log(scale / view().scale) / 0.002;
  fireEvent.wheel(canvas(), { ctrlKey: true, deltaY, clientX, clientY });
  await settled();
  expect(view().scale).toBeCloseTo(scale, 5);
}
const boxes = (root: Element) =>
  Object.fromEntries(
    [...root.querySelectorAll('[data-at]')].map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [element.getAttribute('data-at')!, [x, y, width, height]];
    }),
  );
/** Every element of the canvas is where the same content, scaled as a whole, has it. */
async function expectInPlace(content: Content) {
  whole = render(h(Whole, { ...content, view: view() }));
  await applyUtilities();
  const expected = boxes(whole.container);
  const actual = boxes(shown.container);
  whole.unmount();
  expect(Object.keys(actual)).toEqual(Object.keys(expected));
  for (const [name, box] of Object.entries(expected))
    box.forEach((value, index) =>
      expect(
        Math.abs(actual[name]![index]! - value),
        `${name} ${['x', 'y', 'width', 'height'][index]}`,
      ).toBeLessThan(0.6),
    );
}
const transformedAncestors = (element: Element) => {
  const found: string[] = [];
  for (let up = element.parentElement; up; up = up.parentElement)
    if (getComputedStyle(up).transform !== 'none') found.push(up.tagName);
  return found;
};

beforeEach(() => page.viewport(1200, 740));
afterEach(cleanup);

for (const card of [false, true])
  it(`scales a step around its scrolling list${card ? ' on a card' : ''} without a transform above the list`, async () => {
    const content = { rows: 10, card };
    await show(content);
    await expectInPlace(content);
    for (const scale of [0.5, 0.73, 1.52, 3]) {
      await zoomTo(scale);
      fireEvent.wheel(canvas(), { deltaX: 13.3, deltaY: -7.7 });
      await settled();
      // WebKit draws whatever is under a transform above a scrolling list as a picture at 100%.
      expect(transformedAncestors(scroller())).toEqual([]);
      expect(scroller().scrollHeight).toBeGreaterThan(scroller().clientHeight);
      await expectInPlace(content);
    }
  });

for (const [card, scale] of [
  [false, 0.55],
  [false, 1.52],
  [true, 0.55],
  [true, 1.52],
] as const)
  it(`measures a step${card ? ' with a card' : ''} again when its content or the window changes at ${scale}`, async () => {
    let content: Content = { rows: 10, card };
    const change = async (next: Partial<Content>) => {
      content = { ...content, ...next };
      shown.rerender(h(Canvas, content));
      await settled();
      await expectInPlace(content);
    };
    await show(content);
    await zoomTo(scale);
    await change({ error: true });
    await change({ rows: 2 });
    await change({ rows: 0 });
    await change({ rows: 12, error: false });
    // The list's height follows the window's, and with it the centre of the step.
    await page.viewport(1000, 420);
    await settled();
    await expectInPlace(content);
    await page.viewport(1200, 740);
    await settled();
    await expectInPlace(content);
  });

it('comes together again when the scrolling list leaves the step', async () => {
  const Swap = ({ list }: { list: boolean }) => {
    const { surfaceProps, contentProps, view } = useCanvasPanZoom(LIMITS);
    return h(
      'div',
      { ...surfaceProps, className: SURFACE, 'data-testid': 'canvas' },
      h('output', { hidden: true }, JSON.stringify(view)),
      h(
        'section',
        { ...contentProps, className: SHEET },
        h('h1', null, 'Step'),
        list
          ? h(CanvasScrollList, { className: LIST_HEIGHT, children: rows(10) })
          : h('p', null, 'Nothing found'),
      ),
    );
  };
  shown = render(h(Swap, { list: true }));
  await applyUtilities();
  await zoomTo(2);
  shown.rerender(h(Swap, { list: false }));
  await settled();
  const height = (element: HTMLElement) =>
    element.getBoundingClientRect().height / element.offsetHeight;
  expect(height(shown.getByText('Step'))).toBeCloseTo(2, 2);
  expect(height(shown.getByText('Nothing found'))).toBeCloseTo(2, 2);
});

it('keeps the row under the pointer there through a pinch, however far the list is scrolled', async () => {
  await show({ rows: 20 });
  scroller().scrollTop = 333;
  await settled();
  const row = () => shown.getByText('App 7').getBoundingClientRect();
  const { x, y, height } = row();
  // Whole px, as a wheel event reports them.
  const pointer = { x: Math.round(x) + 5, y: Math.round(y) + 15 };
  const into = (pointer.y - y) / height;
  for (const scale of [1.3, 3.1, 0.6, 1]) {
    for (let step = 0; step < 3; step++)
      await zoomTo(
        view().scale * (scale / view().scale) ** (1 / (3 - step)),
        pointer.x,
        pointer.y,
      );
    const now = row();
    // Half a px is the scroll offset's own rounding.
    expect(
      Math.abs(now.y + now.height * into - pointer.y),
      `at ${scale}`,
    ).toBeLessThan(0.6);
  }
  expect(scroller().scrollTop).toBe(333);
});

it('leaves the list where it is painted until the next frame, so that a press meets the row it aims at', async () => {
  const content = { rows: 10 };
  await show(content);
  await zoomTo(1.3);
  const painted = boxes(scroller());
  // A pan and a zoom, both before the browser gets to paint.
  fireEvent.wheel(canvas(), { deltaX: 40, deltaY: 30 });
  fireEvent.wheel(canvas(), { ctrlKey: true, deltaY: -200, clientX: 431 });
  await Promise.resolve();
  expect(view().scale).toBeGreaterThan(1.8);
  expect(boxes(scroller())).toEqual(painted);
  await settled();
  await expectInPlace(content);
});

it('keeps a scroll of 1 px, and no rounding, through later zooms', async () => {
  await show({ rows: 20 });
  scroller().scrollTop = 79;
  await settled();
  await zoomTo(0.73);
  await zoomTo(1.52);
  await zoomTo(1);
  expect(scroller().scrollTop).toBe(79);
  // 79 is 57.67 there, so 58, and 57 is 78.08.
  await zoomTo(0.73);
  scroller().scrollTop -= 1;
  await settled();
  await zoomTo(1.52);
  await zoomTo(1);
  expect(scroller().scrollTop).toBe(78);
});

it('scrolls the list with the wheel and the keyboard while zoomed, not the canvas', async () => {
  await show({ rows: 20 });
  await zoomTo(0.73, 600, 370);
  const before = view();
  const list = page.elementLocator(scroller());
  await userEvent.wheel(list, { delta: { y: 60 } });
  await expect.poll(() => scroller().scrollTop).toBeGreaterThan(40);
  const wheeled = scroller().scrollTop;
  shown.getByText('App 4').focus({ preventScroll: true });
  await userEvent.keyboard('{ArrowDown}');
  await expect.poll(() => scroller().scrollTop).toBeGreaterThan(wheeled);
  expect(view()).toEqual(before);
});

it('shows no scroll bar at any zoom while every row fits', async () => {
  const content = { rows: 2 };
  await show(content);
  for (let scale = 0.5; scale < 8; scale *= 1.37) {
    await zoomTo(scale);
    const { scrollHeight, clientHeight, offsetWidth, clientWidth } = scroller();
    expect([scrollHeight, clientWidth], `at ${scale}`).toEqual([
      clientHeight,
      offsetWidth,
    ]);
  }
  await expectInPlace(content);
});
