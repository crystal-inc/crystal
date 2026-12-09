import { describe, it, expect } from 'vitest';
import { SDK_API_VERSION } from '@crystal/universal-plugin';
import { negotiate, type HostProfile } from '../src/version';
import { cap } from '../src/capabilities';

const profile = (caps: string[]): HostProfile => ({
  host: 'figma',
  apiVersion: '1.4.0',
  capabilities: new Set(caps.map(cap)),
  remediationMode: 'rebuild',
});

describe('capability negotiation', () => {
  it('passes when version floor met and all required caps present', () => {
    expect(SDK_API_VERSION).toBeTypeOf('string');
    const r = negotiate(
      {
        universal: '>=1.2',
        capabilities: [cap('text'), cap('autoLayoutFlex')],
      },
      profile(['text', 'autoLayoutFlex']),
      '1.3.0',
    );
    expect(r.ok).toBe(true);
    expect(r.missingCapabilities).toEqual([]);
  });

  it('fails and lists missing capabilities (hard load-gate)', () => {
    const r = negotiate(
      { universal: '>=1.0', capabilities: [cap('booleanOps')] },
      profile(['text']),
      '1.3.0',
    );
    expect(r.ok).toBe(false);
    expect(r.missingCapabilities).toEqual(['booleanOps']);
  });

  it('fails when sdk below the required floor', () => {
    const r = negotiate(
      { universal: '>=2.0', capabilities: [] },
      profile([]),
      '1.9.0',
    );
    expect(r.versionOk).toBe(false);
    expect(r.ok).toBe(false);
  });
});
