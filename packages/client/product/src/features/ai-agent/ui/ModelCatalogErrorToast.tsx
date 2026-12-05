import { useMountEffect } from '@repo/shared/react';
import { notify, type ToastHandle } from '@repo/ui-kit/feedback/notify';
import { RotateCw } from '@repo/ui-kit/icons';

const TOAST_ID = 'agent-models:error';
export const MODEL_CATALOG_ERROR_MESSAGE = 'Could not load AI models.';

/** Every mounted surface that reports the failure; the toast lives while any of them does. */
const holders = new Set<{ readonly reload: (() => void) | undefined }>();
let shown: ToastHandle | null = null;

function show() {
  shown = notify(MODEL_CATALOG_ERROR_MESSAGE, {
    id: TOAST_ID,
    severity: 'error',
    durationMs: 0,
    onDismiss: () => {
      shown = null;
    },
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
 * share one toast that goes away when the last of them does. **Reload** refetches through each.
 */
export function ModelCatalogErrorToast({
  onReload,
}: Readonly<{ onReload?: () => void }>) {
  // A surface's reload is its query's refetch, the same function for as long as it is mounted.
  useMountEffect(() => {
    const holder = { reload: onReload };
    holders.add(holder);
    if (!shown) show();
    return () => {
      holders.delete(holder);
      if (holders.size > 0) return;
      shown?.dismiss();
      shown = null;
    };
  });
  return null;
}
