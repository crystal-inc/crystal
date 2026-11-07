import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TypingGreeting } from '@/features/workspace-dashboard/shared/prompt/TypingGreeting';
import {
  erasingDelay,
  GREETING_PHRASES,
  GREETING_TIMING,
  typingDelay,
} from '@/features/workspace-dashboard/shared/prompt/typingGreetingRhythm';

const [FIRST, SECOND] = GREETING_PHRASES;

function mockReducedMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: reduce }));
}

function visiblePhrase(container: HTMLElement) {
  return container
    .querySelector('[data-greeting-phrase]')!
    .textContent!.replaceAll(' ', ' ');
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

describe('TypingGreeting', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('rests, erases, then types the next phrase under one accessible name', () => {
    mockReducedMotion(false);
    const { container } = render(<TypingGreeting lead='Hi Filip,' />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.getAttribute('aria-label')).toBe(`Hi Filip, ${FIRST}`);

    // Still resting just before the hold ends.
    act(() => vi.advanceTimersByTime(GREETING_TIMING.holdMs - 1));
    expect(visiblePhrase(container)).toBe(FIRST);

    // The first letter goes as the hold ends, the rest after each erase delay.
    const erase = sum(
      Array.from({ length: FIRST.length - 1 }, (_, k) => erasingDelay(k + 1)),
    );
    act(() => vi.advanceTimersByTime(1 + erase));
    expect(visiblePhrase(container)).toBe('');

    const type = sum(
      Array.from({ length: SECOND.length - 1 }, (_, i) =>
        typingDelay(SECOND, i + 1),
      ),
    );
    act(() => vi.advanceTimersByTime(GREETING_TIMING.gapMs + type));
    expect(visiblePhrase(container)).toBe(SECOND);
    expect(heading.getAttribute('aria-label')).toBe(`Hi Filip, ${FIRST}`);
  });

  it('types with a varied, word-aware rhythm and erases ever faster', () => {
    const delays = Array.from({ length: SECOND.length - 1 }, (_, i) =>
      typingDelay(SECOND, i + 1),
    );
    expect(new Set(delays).size).toBeGreaterThan(3);
    const afterSpace = SECOND.indexOf(' ') + 1;
    expect(typingDelay(SECOND, afterSpace)).toBeGreaterThan(
      Math.max(...delays.filter((_, i) => SECOND[i] !== ' ')),
    );
    expect(erasingDelay(1)).toBeGreaterThan(erasingDelay(4));
  });

  it('stays on the first phrase with reduced motion', () => {
    mockReducedMotion(true);
    const { container } = render(<TypingGreeting lead='Hi,' />);
    act(() => vi.advanceTimersByTime(60_000));
    expect(visiblePhrase(container)).toBe(FIRST);
  });
});
