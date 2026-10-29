export type ReleasePhase =
  | 'wasm'
  | 'mcp'
  | 'local-ai-server'
  | 'local-ai-resources'
  | 'frontend'
  | 'native-app'
  | 'copy-app'
  | 'provision-profile'
  | 'clear-attributes'
  | 'sign-plugin-host'
  | 'sign-node'
  | 'runtime-manifest'
  | 'sign-app'
  | 'verify-plugin-host'
  | 'verify-app'
  | 'runtime-check'
  | 'notarization-archive'
  | 'app-submit'
  | 'app-wait'
  | 'app-info'
  | 'app-staple'
  | 'app-validate'
  | 'gatekeeper'
  | 'dmg-prepare-tools'
  | 'dmg-install-tools'
  | 'dmg-build-image'
  | 'dmg-verify-image'
  | 'sign-dmg'
  | 'dmg-submit'
  | 'dmg-wait'
  | 'dmg-info'
  | 'dmg-staple'
  | 'dmg-validate'
  | 'node-jit'
  | 'updater-archive'
  | 'updater-sign'
  | 'release-metadata'
  | 'cleanup';

export type ReleaseStepState = 'started' | 'finished' | 'failed';
export type ReleaseProgressReporter = (message: string) => void;

/** This public protocol accepts only fixed vocabulary, never operation details. */
export function reportReleaseStep(
  phase: ReleasePhase,
  state: ReleaseStepState,
  report: ReleaseProgressReporter = console.log,
): void {
  report(`Release step: ${phase} ${state}`);
}

export async function runReleaseStep<T>(
  phase: ReleasePhase,
  operation: () => T | Promise<T>,
  report: ReleaseProgressReporter = console.log,
): Promise<T> {
  reportReleaseStep(phase, 'started', report);
  try {
    const result = await operation();
    reportReleaseStep(phase, 'finished', report);
    return result;
  } catch (error) {
    reportReleaseStep(phase, 'failed', report);
    throw error;
  }
}
