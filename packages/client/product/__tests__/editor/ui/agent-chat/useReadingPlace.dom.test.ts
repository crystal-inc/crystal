/** A chat at its end follows it; a reader who scrolls up stays where they are. */
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useReadingPlace } from '@/features/editor/ui/agent-chat/useReadingPlace';

const VIEW = 300;

/** jsdom has no layout: a list of the given height in a view of 300 px. */
function openChat() {
  const scroll = document.createElement('div');
  const list = document.createElement('ol');
  scroll.append(list);
  let height = 1000;
  let top = 0;
  const moveTo = (next: number) => {
    top = Math.max(0, Math.min(next, height - VIEW));
  };
  Object.defineProperties(scroll, {
    clientHeight: { get: () => VIEW },
    scrollHeight: { get: () => height },
    scrollTop: { get: () => top, set: moveTo },
    scrollBy: { value: (by: ScrollToOptions) => moveTo(top + by.top!) },
  });
  const grow = (by: number) => {
    height += by;
    list.append(document.createElement('li'));
  };
  const drawAbove = (by: number, draw: () => void) =>
    result.current.drawAbove(() => {
      grow(by);
      draw();
    });
  const { result } = renderHook(() =>
    useReadingPlace({ current: scroll }, { current: list }),
  );
  return {
    scroll,
    grow,
    drawAbove: (by: number) => drawAbove(by, () => {}),
    /** The browser holds what is on screen in place itself (scroll anchoring). */
    drawAboveAnchored: (by: number) => drawAbove(by, () => moveTo(top + by)),
    /** Moves the view as the browser does: the event follows with the next frame. */
    read: (by: number) => {
      scroll.scrollTop += by;
      requestAnimationFrame(() => scroll.dispatchEvent(new Event('scroll')));
    },
    fromEnd: () => height - VIEW - top,
  };
}

const frame = () => vi.advanceTimersByTimeAsync(17);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('opens at the end and follows it, however much is added at once', async () => {
  const chat = openChat();
  await frame();
  expect(chat.fromEnd()).toBe(0);
  chat.grow(500);
  // The event of the last scroll arrives after the list has grown.
  chat.scroll.dispatchEvent(new Event('scroll'));
  await frame();
  expect(chat.fromEnd()).toBe(0);
});

it('adds nothing above while the reader scrolls, and goes on after', async () => {
  const chat = openChat();
  await frame();
  expect(chat.drawAbove(400)).toBe(true);
  // A wheel turns before the view has moved.
  chat.scroll.dispatchEvent(new Event('wheel'));
  expect(chat.drawAbove(400)).toBe(false);
  for (let step = 1; step <= 5; step++) {
    chat.read(-100);
    expect(chat.drawAbove(400)).toBe(false);
    await frame();
    expect(chat.fromEnd()).toBe(step * 100);
  }
  await vi.advanceTimersByTimeAsync(200);
  expect(chat.drawAbove(400)).toBe(true);
  await frame();
  expect(chat.fromEnd()).toBe(500);
});

it('leaves what is on screen in place where the browser does so itself', async () => {
  const chat = openChat();
  await frame();
  chat.read(-200);
  await vi.advanceTimersByTimeAsync(200);
  chat.drawAboveAnchored(400);
  await frame();
  expect(chat.fromEnd()).toBe(200);
});

it('lets the reader leave the end slowly while older messages are added', async () => {
  const chat = openChat();
  await frame();
  chat.drawAbove(400);
  for (let step = 0; step < 20; step++) {
    chat.read(-6);
    await frame();
  }
  expect(chat.fromEnd()).toBe(120);
});

it('leaves the reader where they are while an answer grows, until they are back at the end', async () => {
  const chat = openChat();
  await frame();
  chat.grow(20);
  chat.read(-200);
  await frame();
  chat.grow(20);
  await frame();
  expect(chat.fromEnd()).toBe(240);
  chat.read(240);
  await frame();
  chat.grow(80);
  await frame();
  expect(chat.fromEnd()).toBe(0);
});
