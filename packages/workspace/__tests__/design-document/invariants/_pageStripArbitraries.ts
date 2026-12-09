import { fc } from '@fast-check/vitest';
import type {
  PageStripGroup,
  PageStripPage,
} from '../../../src/design-document/pageStripOrder';

const index = fc.stringMatching(/^[a-z]{1,4}$/);

export const groupArb = (id: string): fc.Arbitrary<PageStripGroup> =>
  fc.record({
    id: fc.constant(id),
    name: fc.constant(id),
    color: fc.constantFrom('gray' as const, 'blue' as const, 'green' as const),
    index,
  });

export const pagesArb = (
  groupIds: readonly string[],
): fc.Arbitrary<PageStripPage[]> =>
  fc.uniqueArray(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 6 }),
      name: fc.constant('p'),
      index,
      groupId: fc.constantFrom(null, ...groupIds),
    }),
    { selector: (page) => page.id, maxLength: 12 },
  );
