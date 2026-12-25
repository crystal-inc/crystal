import { describe, expect, it } from 'vitest';
import { modelSwitchNeedsHandoff } from '@/features/agent/domain/modelSwitchNeedsHandoff';

describe('modelSwitchNeedsHandoff', () => {
  it.each([
    ['acp:gemini', 'claude-code-cli'],
    ['acp:gemini', 'acp:opencode'],
    ['codex-cli', 'acp:gemini'],
    ['codex-cli', 'claude-code-cli'],
  ])('hands off from %s to %s', (from, to) => {
    expect(
      modelSwitchNeedsHandoff(`device:${from}:one`, `device:${to}:two`),
    ).toBe(true);
  });

  it.each([
    ['acp:gemini', 'acp:gemini'],
    ['claude-code-cli', 'claude-code-cli'],
  ])('keeps the transcript within %s and %s', (from, to) => {
    expect(
      modelSwitchNeedsHandoff(`device:${from}:one`, `device:${to}:two`),
    ).toBe(false);
  });

  it('reads the adapter, not a colon inside the model value', () => {
    expect(
      modelSwitchNeedsHandoff('device:acp:gemini:a:b', 'device:acp:gemini:c'),
    ).toBe(false);
  });

  it('never hands off for a model that is not a device model', () => {
    expect(
      modelSwitchNeedsHandoff('crystal:fast', 'device:acp:gemini:one'),
    ).toBe(false);
    expect(
      modelSwitchNeedsHandoff('device:acp:gemini:one', 'crystal:fast'),
    ).toBe(false);
  });
});
