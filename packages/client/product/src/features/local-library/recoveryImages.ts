import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceDoc } from '@repo/workspace';

/** Emergency copies keep authored references to images omitted by older .crystal exporters. */
export function reportMissingRecoveryImages(keys: readonly string[]): void {
  if (!keys.length) return;
  const first = keys[0]!;
  const count =
    keys.length === 1
      ? `override image "${first}" is`
      : `${keys.length} override images (including "${first}") are`;
  notify(
    `The ${count} unavailable. The recovery copy keeps the image references. Restore the original images to display them.`,
    {
      severity: 'warning',
      durationMs: 10_000,
    },
  );
}

export async function captureLocalRecoveryUpdate(doc: WorkspaceDoc) {
  const { snapshot, missingOverrideImages } =
    await doc.captureRecoverySnapshot();
  reportMissingRecoveryImages(missingOverrideImages);
  return snapshot.update;
}
