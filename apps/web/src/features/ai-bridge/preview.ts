import type { PresenceProvider } from '@repo/renderer';
import type { PreviewPayload } from '@repo/ai/bridge';

const PREVIEW_LOCAL_KEY = 'ai/preview/local';

export function createPreview(presence: PresenceProvider) {
  return {
    setLocal(payload: PreviewPayload | null): void {
      presence.setLocalKey(PREVIEW_LOCAL_KEY, payload);
    },
  };
}
