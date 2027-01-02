import { expect, it } from 'vitest';
import { AgentCatalogSchema } from './catalog';

it('accepts native and ACP entries and refuses unbounded or foreign values', () => {
  const entry = {
    id: 'acp:gemini',
    displayName: 'Gemini CLI',
    tier: 'popular',
  };
  expect(
    AgentCatalogSchema.safeParse({
      agents: [
        { id: 'claude', displayName: 'Claude Code', tier: 'popular' },
        entry,
      ],
      registry: 'current',
    }).success,
  ).toBe(true);
  for (const bad of [
    { ...entry, id: 'gemini' },
    { ...entry, tier: 'featured' },
    { ...entry, iconUrl: 'http://cdn.example/icon.svg' },
    { ...entry, description: 'x'.repeat(1025) },
    { ...entry, launch: { args: ['--acp'] } },
  ])
    expect(
      AgentCatalogSchema.safeParse({ agents: [bad], registry: 'current' })
        .success,
    ).toBe(false);
  expect(
    AgentCatalogSchema.safeParse({
      agents: Array(257).fill(entry),
      registry: 'current',
    }).success,
  ).toBe(false);
});

it('carries optional per-agent install and sign-in state and stays strict', () => {
  const entry = {
    id: 'acp:gemini',
    displayName: 'Gemini CLI',
    tier: 'popular',
  };
  const parse = (extra: object) =>
    AgentCatalogSchema.safeParse({
      agents: [{ ...entry, ...extra }],
      registry: 'current',
    }).success;
  expect(
    parse({
      installed: 'user',
      signIn: 'not-signed-in',
      everSignedIn: true,
      lastSignInMethod: 'oauth',
      loginCommand: 'gemini',
      signInMethods: [{ id: 'oauth', name: 'Sign in', kind: 'terminal' }],
    }),
  ).toBe(true);
  expect(parse({})).toBe(true);
  expect(
    parse({
      signInMethods: Array(9).fill({ id: 'a', name: 'A', kind: 'agent' }),
    }),
  ).toBe(false);
  expect(parse({ loginCommand: 'x'.repeat(1025) })).toBe(false);
  expect(parse({ unknown: 1 })).toBe(false);
  expect(
    parse({ signInMethods: [{ id: 'a', name: 'A', kind: 'agent', extra: 1 }] }),
  ).toBe(false);
});

it('bounds the agent’s own unavailable message', () => {
  const entry = {
    id: 'acp:gemini',
    displayName: 'Gemini CLI',
    tier: 'popular',
  };
  const parse = (unavailableMessage: string) =>
    AgentCatalogSchema.safeParse({
      agents: [{ ...entry, signIn: 'failed', unavailableMessage }],
      registry: 'current',
    }).success;
  expect(parse('x'.repeat(500))).toBe(true);
  expect(parse('x'.repeat(501))).toBe(false);
  expect(parse('')).toBe(false);
});

it('carries optional access modes and refuses empty or unknown ones', () => {
  const entry = { id: 'claude', displayName: 'Claude Code', tier: 'popular' };
  const parse = (extra: object) =>
    AgentCatalogSchema.safeParse({
      agents: [{ ...entry, ...extra }],
      registry: 'current',
    }).success;
  expect(
    parse({
      accessModes: ['ask', 'full-access'],
      defaultAccessMode: 'full-access',
    }),
  ).toBe(true);
  expect(parse({})).toBe(true);
  expect(parse({ accessModes: [] })).toBe(false);
  expect(parse({ accessModes: ['plan'] })).toBe(false);
  expect(parse({ defaultAccessMode: 'plan' })).toBe(false);
});
