import { describe, expect, it } from 'vitest';
import type { TokenSetStatus } from '@repo/engine/tokens';
import { defaultCreateSetId } from '@/features/tokens/panel/domain/createDefaults';

const statuses = new Map<string, TokenSetStatus>([
  ['base', 'reference-only'],
  ['core', 'enabled'],
  ['acme', 'enabled'],
]);
const orderedSetIds = ['base', 'core', 'acme'];

describe('defaultCreateSetId', () => {
  it('prefers the Set the caller asked for over the filter and last-used Set', () => {
    expect(
      defaultCreateSetId({
        requestedSetId: 'core',
        filterSetId: 'acme',
        lastUsedSetId: 'acme',
        orderedSetIds,
        statuses,
      }),
    ).toBe('core');
  });
  it('falls back past a requested Set that no longer exists', () => {
    expect(
      defaultCreateSetId({
        requestedSetId: 'gone',
        filterSetId: 'acme',
        lastUsedSetId: null,
        orderedSetIds,
        statuses,
      }),
    ).toBe('acme');
  });
  it('prefers the narrowed filter', () => {
    expect(
      defaultCreateSetId({
        filterSetId: 'acme',
        lastUsedSetId: 'core',
        orderedSetIds,
        statuses,
      }),
    ).toBe('acme');
  });
  it('then the last-used Set', () => {
    expect(
      defaultCreateSetId({
        filterSetId: null,
        lastUsedSetId: 'acme',
        orderedSetIds,
        statuses,
      }),
    ).toBe('acme');
  });
  it('then the first enabled Set', () => {
    expect(
      defaultCreateSetId({
        filterSetId: null,
        lastUsedSetId: null,
        orderedSetIds,
        statuses,
      }),
    ).toBe('core');
  });
  it('skips a disabled last-used Set unless the caller explicitly requested it', () => {
    const input = {
      filterSetId: null,
      lastUsedSetId: 'light',
      orderedSetIds: ['light', 'dark'],
      statuses: new Map<string, TokenSetStatus>([
        ['light', 'disabled'],
        ['dark', 'enabled'],
      ]),
    };
    expect(defaultCreateSetId(input)).toBe('dark');
    expect(defaultCreateSetId({ ...input, requestedSetId: 'light' })).toBe(
      'light',
    );
  });
  it('then the first Set when none is enabled', () => {
    expect(
      defaultCreateSetId({
        filterSetId: null,
        lastUsedSetId: null,
        orderedSetIds: ['base'],
        statuses: new Map([['base', 'disabled']]),
      }),
    ).toBe('base');
  });
  it('is null with no Sets (Global is created on save)', () => {
    expect(
      defaultCreateSetId({
        filterSetId: null,
        lastUsedSetId: null,
        orderedSetIds: [],
        statuses: new Map(),
      }),
    ).toBeNull();
  });
  it('ignores ids that no longer exist', () => {
    expect(
      defaultCreateSetId({
        filterSetId: 'gone',
        lastUsedSetId: 'gone',
        orderedSetIds,
        statuses,
      }),
    ).toBe('core');
  });
});
