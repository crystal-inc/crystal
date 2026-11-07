import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StripReorderSession } from '../../../src/list/drag/core/stripReorder';

/** Three 100px slots, 10px apart, along a row whose bottom is y = 30. */
function strip() {
  const row = document.createElement('div');
  row.style.columnGap = '10px';
  const items = ['a', 'b', 'c'].map((id, index) => {
    const element = document.createElement('div');
    element.dataset.id = id;
    const left = index * 110;
    element.getBoundingClientRect = () =>
      ({ left, width: 100, top: 0, bottom: 30, right: left + 100, height: 30 }) as DOMRect;
    row.append(element);
    return { id, element };
  });
  document.body.append(row);
  return { row, items };
}

const shown = (element: HTMLElement) => element.style.transform;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

it('slides the siblings aside while the dragged slot rides the pointer', () => {
  const { items } = strip();
  const [a, b, c] = items.map((item) => item.element);
  const session = new StripReorderSession({ items, sourceId: 'a', startX: 50, startY: 15 });
  expect(a!.hasAttribute('data-strip-dragging')).toBe(true);

  expect(session.move(170, 15)).toMatchObject({ index: 1, detached: false, order: ['b', 'a', 'c'] });
  expect(shown(a!)).toBe('translateX(120px)');
  expect(shown(b!)).toBe('translateX(-110px)');
  expect(shown(c!)).toBe('translateX(0px)');
});

it('keeps the dragged slot within the strip', () => {
  const { items } = strip();
  const session = new StripReorderSession({ items, sourceId: 'a', startX: 50, startY: 15 });
  session.move(-500, 15);
  expect(shown(items[0]!.element)).toBe('translateX(0px)');
  session.move(5000, 15);
  expect(shown(items[0]!.element)).toBe('translateX(220px)');
});

it('tears the slot off below the strip and closes its gap', () => {
  const { items } = strip();
  const [a, b, c] = items.map((item) => item.element);
  const session = new StripReorderSession({ items, sourceId: 'a', startX: 50, startY: 15 });
  expect(session.move(60, 200)).toMatchObject({ detached: true, order: ['a', 'b', 'c'] });
  expect(a!.hasAttribute('data-strip-detached')).toBe(true);
  expect(shown(b!)).toBe('translateX(-110px)');
  expect(shown(c!)).toBe('translateX(-110px)');
});

it('keeps every slot in its original place when detaching a copy', () => {
  const { items } = strip();
  const session = new StripReorderSession({
    items,
    sourceId: 'a',
    startX: 50,
    startY: 15,
    keepSourceOnDetach: true,
  });
  session.move(170, 15);
  expect(session.move(180, 200)).toMatchObject({
    detached: true,
    order: ['a', 'b', 'c'],
  });
  expect(items.map(({ element }) => shown(element))).toEqual([
    'translateX(0px)',
    'translateX(0px)',
    'translateX(0px)',
  ]);
  expect(session.move(170, 15).order).toEqual(['b', 'a', 'c']);
});

it('keeps the titlebar tab in its strip with resistance until the tear threshold', () => {
  const { items } = strip();
  const [source, neighbor] = items.map(({ element }) => element);
  const session = new StripReorderSession({
    items,
    sourceId: 'a',
    startX: 50,
    startY: 15,
  });

  expect(session.move(50, 57)).toMatchObject({
    pulling: true,
    detached: false,
  });
  expect(shown(source!)).toBe('translateX(0px) translateY(7px)');
  expect(shown(neighbor!)).toBe('translateX(0px)');
  expect(session.move(50, 58).detached).toBe(true);
  expect(source!.hasAttribute('data-strip-detached')).toBe(true);
  expect(session.move(50, 15)).toMatchObject({
    pulling: false,
    detached: false,
  });
  expect(shown(source!)).toBe('translateX(0px)');
});

it('waits for the committed order to reach the DOM before letting go', () => {
  const { row, items } = strip();
  const [a, b] = items.map((item) => item.element);
  const session = new StripReorderSession({ items, sourceId: 'a', startX: 50, startY: 15 });
  session.move(170, 15);
  session.settle(['b', 'a', 'c']);
  // The DOM still has the old order: the slots hold their places.
  expect(shown(b!)).toBe('translateX(-110px)');

  row.insertBefore(b!, a!);
  vi.advanceTimersToNextFrame();
  expect(shown(a!)).toBe('');
  expect(shown(b!)).toBe('');
  expect(a!.hasAttribute('data-strip-dragging')).toBe(false);
});

it('slides everything home when the drop changes nothing', () => {
  const { items } = strip();
  const session = new StripReorderSession({ items, sourceId: 'a', startX: 50, startY: 15 });
  session.move(170, 15);
  session.cancel();
  for (const { element } of items) expect(shown(element)).toBe('');
  vi.advanceTimersByTime(200);
  expect(items[0]!.element.hasAttribute('data-strip-dragging')).toBe(false);
  expect(items[0]!.element.style.position).toBe('');
});

it('lands at the end when the pointer passes the last slot, though the slot stops at the edge', () => {
  const { items } = strip();
  const session = new StripReorderSession({ items, sourceId: 'a', startX: 50, startY: 15 });
  expect(session.move(300, 15)).toMatchObject({ index: 2, order: ['b', 'c', 'a'] });
  expect(shown(items[0]!.element)).toBe('translateX(220px)');
});

it('slides the siblings on the strong ease-out curve', () => {
  const { items } = strip();
  new StripReorderSession({ items, sourceId: 'a', startX: 50, startY: 15 });
  expect(items[1]!.element.style.transition).toBe(
    'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)',
  );
});

it('moves the siblings without sliding when reduced motion is asked for', () => {
  const matchMedia = vi
    .spyOn(window, 'matchMedia')
    .mockImplementation(
      (query: string) =>
        ({ matches: query === '(prefers-reduced-motion: reduce)' }) as MediaQueryList,
    );
  const { items } = strip();
  const session = new StripReorderSession({ items, sourceId: 'a', startX: 50, startY: 15 });
  expect(items[1]!.element.style.transition).toBe(
    'transform 0ms cubic-bezier(0.23, 1, 0.32, 1)',
  );
  // The dragged slot still follows the pointer exactly.
  session.move(170, 15);
  expect(items[0]!.element.style.transform).toBe('translateX(120px)');
  matchMedia.mockRestore();
});
