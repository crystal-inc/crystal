import { describe, expect, it } from 'vitest';
import {
  hasProductCapability,
  productAccessSchema,
  type ProductAccess,
  type ProductCapability,
} from './types';

const free: ProductAccess = {
  schemaVersion: 1,
  userId: 'account-a',
  edition: 'free',
  revision: '1',
};
const pro: ProductAccess = { ...free, edition: 'pro' };
const capabilities: readonly ProductCapability[] = [
  'cloud-projects',
  'collaboration',
  'crystal-ai',
  'server-capture',
  'cloud-account',
];

describe('product access', () => {
  it.each(capabilities)('free never grants %s', (capability) => {
    expect(hasProductCapability(free, capability)).toBe(false);
  });
  it.each(capabilities)('pro retains %s', (capability) => {
    expect(hasProductCapability(pro, capability)).toBe(true);
  });
  it('preserves revisions beyond JavaScript integer precision', () => {
    expect(
      productAccessSchema.parse({ ...pro, revision: '9007199254740993' })
        .revision,
    ).toBe('9007199254740993');
  });
  it.each([
    { ...pro, edition: 'trial' },
    { ...pro, edition: 'local' },
    { ...pro, edition: 'full' },
    { ...pro, userId: '' },
    { ...pro, revision: '-1' },
    { ...pro, revision: '01' },
    { ...pro, revision: 1 },
    { ...pro, schemaVersion: 2 },
    { ...free, capabilities: { 'crystal-ai': true } },
  ])('rejects invalid or contradictory wire access %#', (input) => {
    expect(productAccessSchema.safeParse(input).success).toBe(false);
  });
});
