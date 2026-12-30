import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TypingGreeting } from '@/features/workspace-dashboard/shared/prompt/TypingGreeting';
import {
  GREETING_PHRASES,
  GREETING_TIMING,
} from '@/features/workspace-dashboard/shared/prompt/typingGreetingRhythm';

const phrase = () =>
  document
    .querySelector('[data-greeting-phrase]')!
    .textContent!.replaceAll('\u00A0', ' ');

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('changes its phrase while the window is in front', () => {
  render(<TypingGreeting lead='Hi Maya,' />);
  act(() => vi.advanceTimersByTime(GREETING_TIMING.holdMs - 1));
  expect(phrase()).toBe(GREETING_PHRASES[0]);
  act(() => vi.advanceTimersByTime(8_001));
  expect(phrase()).toBe(GREETING_PHRASES[1]);
});

it('rests while the window is not in front and goes on once it is again', () => {
  vi.mocked(document.hasFocus).mockReturnValue(false);
  render(<TypingGreeting lead='Hi Maya,' />);
  act(() => vi.advanceTimersByTime(10 * GREETING_TIMING.holdMs));
  expect(phrase()).toBe(GREETING_PHRASES[0]);
  expect(vi.getTimerCount()).toBe(0);

  vi.mocked(document.hasFocus).mockReturnValue(true);
  fireEvent.focus(window);
  act(() => vi.advanceTimersByTime(GREETING_TIMING.holdMs - 1));
  expect(phrase()).toBe(GREETING_PHRASES[0]);
  act(() => vi.advanceTimersByTime(8_001));
  expect(phrase()).toBe(GREETING_PHRASES[1]);
});

it('finishes the phrase it is typing when the window goes behind', () => {
  render(<TypingGreeting lead='Hi Maya,' />);
  act(() => vi.advanceTimersByTime(GREETING_TIMING.holdMs + 100));
  vi.mocked(document.hasFocus).mockReturnValue(false);
  act(() => vi.advanceTimersByTime(10 * GREETING_TIMING.holdMs));
  expect(phrase()).toBe(GREETING_PHRASES[1]);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps the first phrase with reduced motion', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  render(<TypingGreeting lead='Hi,' />);
  act(() => vi.advanceTimersByTime(60_000));
  expect(phrase()).toBe(GREETING_PHRASES[0]);
});
