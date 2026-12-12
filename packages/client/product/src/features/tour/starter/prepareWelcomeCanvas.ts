import { loadWelcomeImages } from './welcomeImages';

/**
 * The welcome canvas's file, built once and kept. Started while an onboarding is still open, so a
 * finished one waits only for the file to be created, never for the canvas's code or images.
 */
let prepared: Promise<File> | null = null;

export function prepareWelcomeCanvas(): Promise<File> {
  prepared ??= Promise.all([import('./welcomeCanvas'), loadWelcomeImages()])
    .then(([module, images]) => module.welcomeCanvasFile(images))
    .catch((error: unknown) => {
      // A failed load is tried again by the next caller.
      prepared = null;
      throw error;
    });
  return prepared;
}
