import { loadHarfBuzz, registerFont } from '@repo/renderer';
import axios from 'axios';
import interVariable from '@/assets/fonts/InterVariable.ttf?url';
import interVariableItalic from '@/assets/fonts/InterVariable-Italic.ttf?url';

const INTER_SLOTS: readonly { weight: number; italic: boolean }[] = [
  { weight: 400, italic: false },
  { weight: 700, italic: false },
  { weight: 400, italic: true },
  { weight: 700, italic: true },
];

let bootstrapped: Promise<void> | null = null;

/**
 * Register the locally bundled Inter faces on the shared HarfBuzz byte bus.
 * It is renderer infrastructure rather than editor behavior, so detached
 * preview hosts and the mounted editor use the same offline-capable bootstrap.
 */
export function bootstrapBundledFonts(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    const hbPromise = loadHarfBuzz();
    try {
      const [regularBuffer, italicBuffer] = await Promise.all([
        axios.get<ArrayBuffer>(interVariable, { responseType: 'arraybuffer' }).then((r) => r.data),
        axios.get<ArrayBuffer>(interVariableItalic, { responseType: 'arraybuffer' }).then((r) => r.data),
      ]);
      await Promise.all(INTER_SLOTS.map((slot) =>
        registerFont('Inter', slot.italic ? italicBuffer : regularBuffer, {
          weight: slot.weight,
          italic: slot.italic,
          axes: { wght: slot.weight },
          bundled: true,
        }),
      ));
      await hbPromise;
    } catch (error) {
      bootstrapped = null;
      console.error('[bootstrapBundledFonts] bundled font registration failed:', error);
      throw error;
    }
  })();
  return bootstrapped;
}
