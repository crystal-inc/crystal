import { describe, expect, it } from 'vitest';
import { CLIENTS } from '@/features/agent-apps/agentApps';
import {
  AGENT_APP_MARKS,
  AGENT_APP_PICTURES,
} from '@/features/agent-apps/agentAppMarks';

describe('agent app logos', () => {
  it.each(Object.keys(CLIENTS) as (keyof typeof CLIENTS)[])(
    '%s shows its own logo',
    (client) => {
      const { mark } = CLIENTS[client];
      const logos = [
        'provider' in mark,
        client in AGENT_APP_MARKS,
        client in AGENT_APP_PICTURES,
      ].filter(Boolean);
      expect(logos).toHaveLength(1);
    },
  );
});
