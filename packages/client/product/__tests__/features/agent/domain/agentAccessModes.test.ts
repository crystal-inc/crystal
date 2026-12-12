import { describe, expect, it } from 'vitest';
import type { AgentCatalogEntry } from '@repo/api-contracts';
import {
  accessModeAfterSwitch,
  accessModeForTurn,
  defaultAccessMode,
} from '@/features/agent/domain/agentAccessModes';

const gemini = {
  accessModes: ['ask', 'accept-edits', 'full-access'],
} satisfies Pick<AgentCatalogEntry, 'accessModes'>;
const codex = {
  accessModes: ['ask', 'approve-for-me', 'full-access'],
} satisfies Pick<AgentCatalogEntry, 'accessModes'>;

describe('conversation access modes', () => {
  it('starts with full access when offered', () => {
    expect(defaultAccessMode({ ...gemini, defaultAccessMode: 'ask' })).toBe(
      'full-access',
    );
  });

  it('uses the offered agent default or falls back to the first offered mode', () => {
    expect(
      defaultAccessMode({
        accessModes: ['ask', 'accept-edits'],
        defaultAccessMode: 'accept-edits',
      }),
    ).toBe('accept-edits');
    expect(defaultAccessMode({ accessModes: ['accept-edits', 'ask'] })).toBe(
      'accept-edits',
    );
  });

  it('falls back to ask when switching from Claude to Gemini on approve for me', () => {
    expect(accessModeAfterSwitch('approve-for-me', gemini)).toBe('ask');
  });

  it('keeps full access when switching from Claude to Codex', () => {
    expect(accessModeAfterSwitch('full-access', codex)).toBe('full-access');
  });

  it('uses another offered mode ahead of full access when ask is unavailable', () => {
    expect(
      accessModeAfterSwitch('ask', {
        accessModes: ['full-access', 'accept-edits', 'approve-for-me'],
      }),
    ).toBe('accept-edits');
    expect(accessModeAfterSwitch('ask', { accessModes: ['full-access'] })).toBe(
      'full-access',
    );
  });

  it('has no mode for an entry without access modes', () => {
    expect(defaultAccessMode({})).toBeNull();
    expect(accessModeAfterSwitch('ask', {})).toBeNull();
    expect(accessModeForTurn('ask', null)).toBeUndefined();
    expect(accessModeForTurn('ask', {})).toBeUndefined();
  });

  it('uses the default for an unset conversation and rechecks stored modes before a turn', () => {
    expect(accessModeForTurn(null, gemini)).toBe('full-access');
    expect(accessModeForTurn('accept-edits', gemini)).toBe('accept-edits');
    expect(accessModeForTurn('approve-for-me', gemini)).toBe('ask');
  });
});
