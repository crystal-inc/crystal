import { describe, expect, it } from 'vitest';
import { agentSessionDisplayTitle } from '@/features/agent/domain/agentSessionTitle';

describe('agentSessionDisplayTitle', () => {
  it('reads a canvas reference as its label', () => {
    expect(
      agentSessionDisplayTitle('[Account — Emails](crystal-node:a1) Fix the mails'),
    ).toBe('Account — Emails Fix the mails');
  });

  it('keeps a reference apart from the words it runs into', () => {
    expect(
      agentSessionDisplayTitle('[Account — Emails](crystal-node:a1)Fix the mails'),
    ).toBe('Account — Emails Fix the mails');
  });

  it('keeps the label of a reference the title was cut inside', () => {
    expect(
      agentSessionDisplayTitle('[Account — Emails (redesign)](crystal-node:a1%2'),
    ).toBe('Account — Emails (redesign)');
  });

  it('leaves plain titles and other brackets alone', () => {
    expect(agentSessionDisplayTitle('[F1] Review the  components')).toBe(
      '[F1] Review the components',
    );
  });
});
