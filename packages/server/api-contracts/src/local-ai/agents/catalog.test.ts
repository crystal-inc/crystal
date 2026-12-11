import { expect, it } from 'vitest';
import { AgentCatalogSchema } from './catalog';

it('accepts native and ACP entries and refuses unbounded or foreign values', () => {
  const entry = { id: 'acp:gemini', displayName: 'Gemini CLI', tier: 'popular' };
  expect(
    AgentCatalogSchema.safeParse({
      agents: [{ id: 'claude', displayName: 'Claude Code', tier: 'popular' }, entry],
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
    expect(AgentCatalogSchema.safeParse({ agents: [bad], registry: 'current' }).success).toBe(
      false,
    );
  expect(
    AgentCatalogSchema.safeParse({ agents: Array(257).fill(entry), registry: 'current' }).success,
  ).toBe(false);
});
