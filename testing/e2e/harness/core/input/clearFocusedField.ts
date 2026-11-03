import type { Input } from './input.ts';
import type { InputAdapterKey } from '../runtime/adapters.ts';
import { KEYBOARD_SEQUENCE_INTERVAL_MS } from './motionProfile.ts';
import {
  observedValue,
  waitUntilValue,
  type WaitObservation,
} from '../wait.ts';

const FIELD_VALUE_REPLACEMENT = {
  'web-bidi': 'selection',
  'macos-native-pointer': 'explicit-clear',
  'macos-w3c': 'explicit-clear',
  'appium-touch': 'explicit-clear',
} as const satisfies Record<InputAdapterKey, 'selection' | 'explicit-clear'>;

/**
 * Empty the focused text field so the next typing replaces its value. Native
 * macOS key injection inserts at the caret without replacing a selection, so
 * those adapters delete the text explicitly after selecting it.
 */
export async function clearFocusedField(
  input: Pick<Input, 'keyboard'>,
  adapter: InputAdapterKey,
  read: () => Promise<string>,
  observe: () => Promise<WaitObservation<string>>,
  description: string,
): Promise<void> {
  await input.keyboard.press('Meta+a');
  if (FIELD_VALUE_REPLACEMENT[adapter] !== 'explicit-clear') return;
  await input.keyboard.press('Backspace');
  const remainder = await read();
  if (remainder.length === 0) return;
  const characterCount = [...remainder].length;
  await input.keyboard.pressSequence(
    [
      ...Array.from({ length: characterCount }, () => 'ArrowRight'),
      ...Array.from({ length: characterCount }, () => 'Backspace'),
    ],
    { intervalMs: KEYBOARD_SEQUENCE_INTERVAL_MS },
  );
  await waitUntilValue(
    async () => {
      const observation = await observe();
      // Input contents may be credentials; failure artifacts retain only emptiness.
      return observation.kind === 'value'
        ? observedValue(observation.value.length === 0)
        : observation;
    },
    (empty) => empty,
    {
      description: `${description} to clear before replacement`,
    },
  );
}
