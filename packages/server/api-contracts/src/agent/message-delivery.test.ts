import { describe, expect, it } from 'vitest';
import { agentMessageDelivery } from './message-delivery';

describe('agentMessageDelivery', () => {
  // `requested` is how the message was sent: a plain send asks for nothing, the alternate
  // send (e.g. Cmd+Enter) names the other delivery.
  it.each([undefined, 'steer', 'queue'] as const)(
    'queues a message for another agent however it was sent (%s)',
    (requested) => {
      expect(
        agentMessageDelivery({
          ...(requested ? { requested } : {}),
          switchesAgent: true,
        }),
      ).toBe('queue');
    },
  );

  it.each([
    [undefined, 'steer'],
    ['steer', 'steer'],
    ['queue', 'queue'],
  ] as const)(
    'sends a message for the same agent as asked (%s → %s)',
    (requested, delivery) => {
      expect(
        agentMessageDelivery({
          ...(requested ? { requested } : {}),
          switchesAgent: false,
        }),
      ).toBe(delivery);
    },
  );
});
