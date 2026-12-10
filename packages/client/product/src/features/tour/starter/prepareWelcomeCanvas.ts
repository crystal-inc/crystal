/**
 * The welcome canvas's file, built once and kept. Started while an onboarding is still open, so a
 * finished one waits only for the file to be created, never for the canvas's code.
 */
let prepared: Promise<File> | null = null;

export function prepareWelcomeCanvas(): Promise<File> {
  prepared ??= import('./welcomeCanvas')
    .then((module) => module.welcomeCanvasFile())
    .catch((error: unknown) => {
      // A failed load is tried again by the next caller.
      prepared = null;
      throw error;
    });
  return prepared;
}
