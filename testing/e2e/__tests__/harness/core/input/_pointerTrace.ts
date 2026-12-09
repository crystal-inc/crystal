import type {
  W3cPointerButton,
  W3cPointerInputSource,
} from '../../../../harness/core/input/encoding/w3c.ts';

/**
 * Test-only assertion helper for the gesture suite. It reduces a pointer step
 * sequence to a readable, order-preserving trace so a test can assert the exact
 * command ordering without coupling to coordinates. Lives under `__tests__`
 * (underscore-prefixed so test discovery ignores it) because nothing in the
 * shipping harness consumes it — only `gesture.test.ts` does.
 */

export type PointerButtonLabel = 'left' | 'middle' | 'right';

export type PointerTraceToken =
  | 'move'
  | `down:${PointerButtonLabel}`
  | `up:${PointerButtonLabel}`
  | `pause:${number}`;

const BUTTON_LABELS: Readonly<Record<W3cPointerButton, PointerButtonLabel>> =
  Object.freeze({ 0: 'left', 1: 'middle', 2: 'right' });

/**
 * One token per step (`['move', 'down:left', 'up:left']`, …), preserving order.
 */
export function pointerTrace(
  steps: W3cPointerInputSource['actions'],
): readonly PointerTraceToken[] {
  return steps.map((step): PointerTraceToken => {
    switch (step.type) {
      case 'pointerMove':
        return 'move';
      case 'pointerDown':
        return `down:${BUTTON_LABELS[step.button]}`;
      case 'pointerUp':
        return `up:${BUTTON_LABELS[step.button]}`;
      case 'pause':
        return `pause:${step.duration}`;
    }
  });
}
