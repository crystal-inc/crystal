import { describe, expect, it } from 'vitest';
import {
  hasProductCapability,
  productAccessSchema,
  type ProductAccess,
  type ProductCapability,
} from './types';

const local: ProductAccess = {
  schemaVersion: 1,
  userId: 'account-a',
  edition: 'local',
  revision: '1',
};
const full: ProductAccess = { ...local, edition: 'full' };
const capabilities: readonly ProductCapability[] = [
  'cloud-projects',
  'collaboration',
  'crystal-ai',
  'server-capture',
  'cloud-account',
];

describe('product access', () => {
  it.each(capabilities)('local never grants %s', (capability) => {
    expect(hasProductCapability(local, capability)).toBe(false);
  });
  it.each(capabilities)('full retains %s', (capability) => {
    expect(hasProductCapability(full, capability)).toBe(true);
  });
  it('preserves revisions beyond JavaScript integer precision', () => {
    expect(
      productAccessSchema.parse({ ...full, revision: '9007199254740993' })
        .revision,
    ).toBe('9007199254740993');
  });
  it.each([
    { ...full, edition: 'trial' },
    { ...full, userId: '' },
    { ...full, revision: '-1' },
    { ...full, revision: '01' },
    { ...full, revision: 1 },
    { ...full, schemaVersion: 2 },
    { ...local, capabilities: { 'crystal-ai': true } },
  ])('rejects invalid or contradictory wire access %#', (input) => {
    expect(productAccessSchema.safeParse(input).success).toBe(false);
  });
});
