import { expect, it, vi } from 'vitest';
import { createNativeHaptics } from '../../src/host/haptics';

it('plays each feedback through the native command without waiting on it', () => {
  const invoke = vi.fn(() => Promise.resolve());
  createNativeHaptics(invoke).perform('detent');
  expect(invoke).toHaveBeenCalledWith('perform_haptic', { feedback: 'detent' });
});

it('swallows a failed native call, since feedback is never worth an error', async () => {
  const invoke = vi.fn(() => Promise.reject(new Error('no trackpad')));
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  createNativeHaptics(invoke).perform('tick');
  await new Promise((resolve) => setTimeout(resolve, 0));
  process.off('unhandledRejection', unhandled);
  expect(unhandled).not.toHaveBeenCalled();
});
