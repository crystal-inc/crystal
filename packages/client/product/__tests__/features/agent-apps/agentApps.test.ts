import { describe, expect, it } from 'vitest';
import { alsoIn } from '@/features/agent-apps/agentApps';

describe('apps running on another app’s settings', () => {
  it('names one or two, and counts the rest beside a tooltip naming all', () => {
    expect(alsoIn([])).toBeNull();
    expect(alsoIn(['T3 Code'])).toEqual({
      short: 'Also in T3 Code',
      full: 'Also in T3 Code',
    });
    expect(alsoIn(['Conductor', 'T3 Code'])?.short).toBe(
      'Also in Conductor and T3 Code',
    );
    expect(
      alsoIn(['Codex app', 'Conductor', 'T3 Code', 'Zed', 'Warp', 'Kiro', 'Amp']),
    ).toEqual({
      short: 'Also in Codex app, Conductor and 5 more',
      full: 'Also in Codex app, Conductor, T3 Code, Zed, Warp, Kiro and Amp',
    });
  });
});
