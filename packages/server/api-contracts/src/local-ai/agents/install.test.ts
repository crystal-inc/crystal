import { describe, expect, it } from 'vitest';
import {
  AgentBindingSchema,
  AgentBindingsSchema,
  AgentInstallPlanSchema,
} from './install';

const user = {
  source: 'user',
  agentId: 'acp:gemini',
  path: '/usr/local/bin/gemini',
} as const;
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
  const { sha256: _sha256, ...binaryWithoutDigest } = binary;

  it.each([
    user,
    binary,
    npm,
    binaryWithoutDigest,
    { ...binary, archive: 'https://example.com:443/cursor.tar.gz' },
    { ...binary, cmd: './cursor-agent' },
    { ...binary, cmd: 'cursor-agent' },
    { ...binary, cmd: 'dist//cursor' },
    { ...binary, cmd: 'dist/./cursor' },
    { ...binary, cmd: 'dist/.' },
    { ...binary, cmd: 'a'.repeat(1024) },
    { ...npm, version: '1.2.3+build-5' },
    { ...npm, version: 'a'.repeat(64) },
    { ...npm, package: '@google/gemini-cli' },
    { ...npm, package: 'opencode-ai' },
    { ...npm, package: 'a.b_c~d' },
  ])('accepts a $source plan', (plan) => {
    expect(AgentInstallPlanSchema.parse(plan)).toEqual(plan);
  });

  it.each<[string, unknown]>([
    ['an unknown key', { ...npm, extra: 1 }],
    ['a traversing version', { ...npm, version: '../1' }],
    ['a dot-leading version', { ...npm, version: '.1' }],
    ['a version containing ..', { ...npm, version: '1..2' }],
    ['a version containing a separator', { ...npm, version: 'a/b' }],
    ['an overlong version', { ...npm, version: 'a'.repeat(65) }],
    ...[
      'http://example.com/a.tgz',
      'ftp://example.com/a.tgz',
      'https://user@example.com/a.tgz',
      'https://user:pw@example.com/a.tgz',
      'https://example.com:8443/a.tgz',
      'not a url',
      '/relative/a.tgz',
    ].map((archive): [string, unknown] => [
      `the archive ${archive}`,
      { ...binary, archive },
    ]),
    ...[
      '/usr/bin/cursor',
      '../cursor',
      'dist/../cursor',
      '././cursor',
      'dist/',
      './',
      '.',
      'cur\0sor',
      'dist/../cursor/..',
      'é'.repeat(513),
    ].map((cmd): [string, unknown] => [`the cmd ${cmd}`, { ...binary, cmd }]),
    ['an uppercase sha256', { ...binary, sha256: 'A'.repeat(64) }],
    ['a relative path', { ...user, path: 'bin/gemini' }],
    ['a path with NUL', { ...user, path: '/bin/ge\0mini' }],
    ['an overlong package', { ...npm, package: 'a'.repeat(215) }],
    ...['-rf', '../x', 'a:b', 'pkg@1', '@scope/', 'UPPER', 'a b'].map(
      (name): [string, unknown] => [
        `the package name ${name}`,
        { ...npm, package: name },
      ],
    ),
  ])('rejects %s', (_name, plan) => {
    expect(AgentInstallPlanSchema.safeParse(plan).success).toBe(false);
  });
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
    expect(AgentBindingSchema.safeParse({ ...binding, extra: 1 }).success).toBe(
      false,
    );
    expect(
      AgentBindingSchema.safeParse({ ...binding, runtime: 'bun' }).success,
    ).toBe(false);
  });
  it('keys bindings by ACP agent id only', () => {
    expect(
      AgentBindingsSchema.safeParse({ 'acp:gemini': binding }).success,
    ).toBe(true);
    expect(AgentBindingsSchema.safeParse({ claude: binding }).success).toBe(
      false,
    );
  });
  it('accepts versioned launch settings and rejects malformed arguments', () => {
    const registryLaunch = { args: ['--acp'], env: { EXAMPLE: 'value' } };
    expect(AgentBindingSchema.parse({ ...binding, registryLaunch })).toEqual({
      ...binding,
      registryLaunch,
    });
    expect(
      AgentBindingSchema.safeParse({
        ...binding,
        registryLaunch: { ...registryLaunch, args: ['before\0after'] },
      }).success,
    ).toBe(false);
  });
});
