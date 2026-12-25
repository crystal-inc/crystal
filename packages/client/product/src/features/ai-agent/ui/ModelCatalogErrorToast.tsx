import { useMountEffect } from '@repo/shared/react';
import type { ToastHandle } from '@repo/ui-kit/feedback/notify';
import { RotateCw } from '@repo/ui-kit/icons';
import { notifyRetryableFailure } from '@/shared/notifyFailure';

const TOAST_ID = 'agent-models:error';
export const MODEL_CATALOG_ERROR_MESSAGE = 'Could not load AI models.';

/** One notification per outage, even if another surface mounts after dismissal. */
const holders = new Set<{ readonly reload: (() => void) | undefined }>();
let shown: ToastHandle | null = null;

function show() {
  shown = notifyRetryableFailure(MODEL_CATALOG_ERROR_MESSAGE, {
    id: TOAST_ID,
    button: {
      text: 'Reload',
      icon: RotateCw,
      action: () => {
        for (const holder of holders) holder.reload?.();
        return false;
      },
    },
  });
}

/**
 * The model catalog failed to load, said ONCE, in the app's corner: every AI surface on screen
 * (the composer, the sidebar, the chat, Settings) mounts this instead of its own notice, and they
 * share one timed toast. Leaving the last surface clears it early. Reload refetches through each.
 */
export function ModelCatalogErrorToast({
  onReload,
}: Readonly<{ onReload?: () => void }>) {
  // A surface's reload is its query's refetch, the same function for as long as it is mounted.
  useMountEffect(() => {
    const holder = { reload: onReload };
    holders.add(holder);
    if (holders.size === 1) show();
    return () => {
      holders.delete(holder);
      if (holders.size > 0) return;
      shown?.dismiss();
      shown = null;
    };
  });
  return null;
}
