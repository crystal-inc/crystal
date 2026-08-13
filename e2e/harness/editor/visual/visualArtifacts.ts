export { artifactPath, e2eRoot as E2E_ROOT } from '../../../config/paths.ts';

const SAFE_VISUAL_TAG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function assertVisualTag(tag: string): void {
  if (!SAFE_VISUAL_TAG.test(tag)) {
    throw new Error(
      `Canvas visual tag must be safe lowercase kebab-case; received ${JSON.stringify(tag)}`,
    );
  }
}
