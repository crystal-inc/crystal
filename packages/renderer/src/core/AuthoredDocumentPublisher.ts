import type {
  AuthoredDocumentPreview,
  PresenceProvider,
} from './PresenceProvider';

const activePublishers = new WeakMap<PresenceProvider, object>();

/** Explicit authored document bodies; private preview owners are never observed. */
export function createAuthoredDocumentPublisher(
  presence: PresenceProvider,
  previewId: string,
): {
  publish(pages: AuthoredDocumentPreview['pages']): void;
  clear(): void;
} {
  const token = {};
  return {
    publish(pages) {
      activePublishers.set(presence, token);
      presence.publishLocalDocumentPreview?.({ previewId, pages });
    },
    clear() {
      if (activePublishers.get(presence) !== token) return;
      activePublishers.delete(presence);
      presence.publishLocalDocumentPreview?.(null);
    },
  };
}
