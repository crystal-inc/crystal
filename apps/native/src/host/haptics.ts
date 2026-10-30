import type { HapticsHost } from '@repo/product/platform';

type Invoke = (
  command: string,
  args: Record<string, unknown>,
) => Promise<unknown>;

/** The trackpad plays feedback in the background; a failed call stays silent. */
export function createNativeHaptics(invoke: Invoke): HapticsHost {
  return {
    perform(feedback) {
      void invoke('perform_haptic', { feedback }).catch(() => undefined);
    },
  };
}
