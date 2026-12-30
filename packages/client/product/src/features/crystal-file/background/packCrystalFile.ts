/**
 * The background task that writes a `.crystal` container: it hashes every
 * entry and zips them, which takes seconds for a design with many pictures.
 *
 * The worker imports this module: it must not import the runner.
 */
import { pack, type CrystalBundle } from '@repo/crystal-format';
import { defineBackgroundTask } from '@/shared/background/backgroundTask';

export const packCrystalFileTask = defineBackgroundTask<
  CrystalBundle,
  Uint8Array
>({
  name: 'crystal-file/pack',
  run(bundle) {
    const file = pack(bundle);
    return {
      output: file,
      transfer: file.buffer instanceof ArrayBuffer ? [file.buffer] : [],
    };
  },
});
