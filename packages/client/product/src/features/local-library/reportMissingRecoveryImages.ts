import { notify } from '@repo/ui-kit/feedback/notify';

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
