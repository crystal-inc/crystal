import { describe, expect, it } from 'vitest';
import { AGENT_VERSION_PATTERN, AgentBindingSchema, AgentInstallPlanSchema } from './install';

const user = { source: 'user', agentId: 'acp:gemini', path: '/usr/local/bin/gemini' } as const;
const binary = {
  source: 'binary',
  agentId: 'acp:cursor',
  version: '1.2.3',
  archive: 'https://example.com/cursor.tar.gz?channel=stable',
  sha256: 'a'.repeat(64),
  cmd: 'dist/cursor-agent',
} as const;
const npm = {
  source: 'npm',
  agentId: 'acp:opencode',
  version: '0.4.0-beta.1',
  package: '@scope/opencode',
} as const;

describe('AgentInstallPlanSchema', () => {
  it.each([user, binary, npm])('round-trips a $source plan', (plan) => {
    expect(AgentInstallPlanSchema.parse(plan)).toEqual(plan);
  });

  it.each([
    ['an unknown key', { ...npm, extra: 1 }],
    ['a traversing version', { ...npm, version: '../1' }],
    ['a dot-leading version', { ...npm, version: '.1' }],
    ['a version containing ..', { ...npm, version: '1..2' }],
    ['an uppercase sha256', { ...binary, sha256: 'ABC' }],
    ['a relative path', { ...user, path: 'bin/gemini' }],
    ['a path with NUL', { ...user, path: '/bin/ge\0mini' }],
    ['a native agent id', { ...user, agentId: 'claude' }],
    ['an overlong package', { ...npm, package: 'a'.repeat(215) }],
  ])('rejects %s', (_name, plan) => {
    expect(AgentInstallPlanSchema.safeParse(plan).success).toBe(false);
  });
});

it('matches only safe version strings', () => {
  expect(AGENT_VERSION_PATTERN.test('1.2.3+build-5')).toBe(true);
  expect(AGENT_VERSION_PATTERN.test('a/b')).toBe(false);
});

describe('AgentBindingSchema', () => {
  const binding = {
    path: '/data/gemini',
    runtime: 'node',
    version: '1.0.0',
    source: 'crystal',
    verified: false,
  };
  it('accepts a binding and stays strict', () => {
    expect(AgentBindingSchema.parse(binding)).toEqual(binding);
    expect(AgentBindingSchema.safeParse({ ...binding, extra: 1 }).success).toBe(false);
    expect(AgentBindingSchema.safeParse({ ...binding, runtime: 'bun' }).success).toBe(false);
  });
});
