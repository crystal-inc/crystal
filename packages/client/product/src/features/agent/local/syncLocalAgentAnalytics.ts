import type { ApiClient } from '@/shared/api/client';
import type { LocalAgentHost } from '@/platform';
import { privacySettings } from '@/features/analytics-privacy/analyticsPrivacy';
import { createLocalAgentClient } from './localAgentClient';

export function syncLocalAgentAnalytics(input: {
  accountId: string;
  host: Pick<LocalAgentHost, 'fetch'>;
  api: ApiClient['productAnalytics'];
  signal: AbortSignal;
  libraries: ReadonlySet<string>;
  isAuthenticated(): boolean;
}) {
  const { accountId, host, api, signal, libraries } = input;
  const authority = () => {
    const policy = privacySettings.getSnapshot().policy;
    return policy?.accountId === accountId ? policy : null;
  };
  const flush = async () => {
    if (!input.isAuthenticated() || !authority()) return;
    for (const libraryId of libraries) {
      signal.throwIfAborted();
      const agent = createLocalAgentClient({
        fetch: (request) => {
          const scoped = new Request(request, {
            signal: AbortSignal.any([request.signal, signal]),
          });
          scoped.headers.set('x-crystal-local-library', libraryId);
          return host.fetch(scoped);
        },
      }).agent;
      for (let batch = 0; batch < 5; batch++) {
        if (!input.isAuthenticated() || !authority()) return;
        const pending = await agent
          .pendingAnalytics({}, { signal })
          .catch(() => undefined);
        // A closed or older local library can be unavailable independently of the others.
        if (!pending) break;
        const { events } = pending;
        if (!events.length) break;
        const policy = authority();
        if (!policy || !input.isAuthenticated()) return;
        const allowed = events.filter(
          ({ consent }) =>
            policy.purposes.product &&
            consent &&
            consent.deviceId === policy.deviceId &&
            consent.accountGeneration === policy.accountGeneration &&
            consent.deviceGeneration === policy.deviceGeneration,
        );
        const discarded = events
          .filter((event) => !allowed.includes(event))
          .map((event) => event.eventId);
        if (discarded.length)
          await agent.acknowledgeAnalytics({ eventIds: discarded }, { signal });
        if (!allowed.length) continue;
        if (authority() !== policy) return;
        const result = await api.record({ events: allowed }, { signal });
        await agent.acknowledgeAnalytics(
          {
            eventIds: [
              ...result.acceptedEventIds,
              ...result.rejected.map(({ eventId }) => eventId),
            ],
          },
          { signal },
        );
      }
    }
  };
  let running = false;
  const schedule = () => {
    if (running || signal.aborted) return;
    running = true;
    void flush()
      .catch(() => {})
      .finally(() => {
        running = false;
      });
  };
  const timer = window.setInterval(schedule, 5000);
  window.addEventListener('online', schedule, { signal });
  signal.addEventListener('abort', () => window.clearInterval(timer), {
    once: true,
  });
  return schedule;
}
