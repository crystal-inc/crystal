import { describe, expect, it, vi } from 'vitest';
import { createAuthoredDocumentPublisher } from '../../src/core/AuthoredDocumentPublisher';
import type { PresenceProvider } from '../../src/core/PresenceProvider';

describe('authored document publisher ownership', () => {
  it('replaces complete frames and prevents an older owner clearing a newer gesture', () => {
    const presence: PresenceProvider = {
      getLocalPresence: () => null,
      setLocalPresence: () => {},
      getRemotePresences: () => new Map(),
      subscribe: () => () => {},
      setLocalKey: () => {},
      setSharedKey: () => {},
      getKeyedPresences: () => new Map(),
      subscribeKeyed: () => () => {},
    };
    const publish = vi.fn();
    presence.publishLocalDocumentPreview = publish;
    const old = createAuthoredDocumentPublisher(presence, 'old');
    const next = createAuthoredDocumentPublisher(presence, 'new');
    const pages = new Map();
    old.publish(pages);
    next.publish(pages);
    old.clear();
    expect(publish.mock.calls).toHaveLength(2);
    expect(publish.mock.calls[1]?.[0]).toEqual({ previewId: 'new', pages });
    next.clear();
    expect(publish).toHaveBeenLastCalledWith(null);
    next.clear();
    expect(publish).toHaveBeenCalledTimes(3);
  });
});
