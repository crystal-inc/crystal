import { createCacheScope } from '@repo/shared';
import { loadWelcomeImages } from './welcomeImages';

/**
 * The welcome canvas's file, built once. Started while an onboarding is still open, so a finished
 * one waits only for the file to be created, never for the canvas's code or images.
 *
 * Owner: this module. Valid for the session (bundled code and images); released once the canvas
 * is settled. One entry. A failed build is dropped, so the next caller tries again.
 */
const scope = createCacheScope();
const prepared = scope.slot<Promise<File> | null>(null);

export function prepareWelcomeCanvas(): Promise<File> {
  if (prepared.current) return prepared.current;
  const token = scope.capture();
  const build = Promise.all([import('./welcomeCanvas'), loadWelcomeImages()])
    .then(([module, images]) => module.welcomeCanvasFile(images))
    .catch((error: unknown) => {
      if (scope.isCurrent(token) && prepared.current === build)
        prepared.current = null;
      throw error;
    });
  prepared.current = build;
  return build;
}

/** Frees the built file once the welcome canvas is opened or given up. */
export function releaseWelcomeCanvas(): void {
  scope.clear();
}
