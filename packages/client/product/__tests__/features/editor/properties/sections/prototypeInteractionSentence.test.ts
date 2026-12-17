import { describe, expect, it } from 'vitest';
import {
  formatPrototypeDelay,
  prototypeInteractionSentence,
} from '@/features/editor/ui/properties/sections/prototypeInteractionSentence';

const screens = [{ id: 'detail', name: 'Detail' }];

describe('prototypeInteractionSentence', () => {
  it('formats delays in ms under a second, in seconds from there', () => {
    expect(formatPrototypeDelay(800)).toBe('800 ms');
    expect(formatPrototypeDelay(1000)).toBe('1 s');
    expect(formatPrototypeDelay(1500)).toBe('1.5 s');
  });

  it('omits an instant animation and names a missing frame', () => {
    expect(
      prototypeInteractionSentence(
        {
          id: 'a',
          trigger: { kind: 'click' },
          action: {
            kind: 'navigate',
            frameId: 'gone',
            transition: {
              kind: 'instant',
              durationMs: 300,
              easing: 'ease-out',
            },
          },
        },
        screens,
      ),
    ).toMatchObject({
      label: 'On click → Missing frame',
      animation: null,
      broken: true,
    });
  });

  it('shows a slide by the way the screen moves', () => {
    expect(
      prototypeInteractionSentence(
        {
          id: 'a',
          trigger: { kind: 'after-delay', delayMs: 2000 },
          action: {
            kind: 'navigate',
            frameId: 'detail',
            transition: {
              kind: 'slide-in',
              direction: 'down',
              durationMs: 300,
              easing: 'ease-out',
            },
          },
        },
        screens,
      ).label,
    ).toBe('After 2 s → Detail, Slide in ↑');
  });
});
