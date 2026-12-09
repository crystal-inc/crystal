import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { diff } from '../../../src/diff/diff';
import { rebaseOntoFreshDocument } from '../../../src/diff/rebaseOntoFreshDocument';
import { emptyDocument } from '../../../src/model/document';
import type { CrystalDocument } from '../../../src/model/types';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import {
  PROPERTY_TIMEOUT_MS,
  documentArb,
} from '../../text/invariants/_arbitraries';

/**
 * A design as an import reads it: through the text, so its values are what
 * `parse` builds (the arbitrary's own dictionaries have no prototype).
 */
const parsedDocumentArb = documentArb.map((doc) => {
  const parsed = parse(print(doc), { mode: 'strict' });
  if (!parsed.ok)
    throw new Error('documentArb must round-trip through the text');
  return parsed.doc;
});

/**
 * A target and a document that is empty but for pages: some share the
 * target's page ids (under its name or another), some are its own.
 */
const pairArb = parsedDocumentArb.chain((target) =>
  fc
    .tuple(
      fc.subarray([...target.pages]),
      fc.array(fc.boolean(), {
        minLength: target.pages.length,
        maxLength: target.pages.length,
      }),
      fc.uniqueArray(fc.stringMatching(/^[a-z]{1,4}$/), { maxLength: 2 }),
      fc.boolean(),
    )
    .map(
      ([shared, renamed, extra, extraFirst]): [
        CrystalDocument,
        CrystalDocument,
      ] => {
        const own = extra.map((id) => ({
          id: `fresh-${id}`,
          name: `Page ${id}`,
        }));
        const kept = shared.map((page, index) => ({
          id: page.id,
          name: renamed[index] ? `${page.name} (old)` : page.name,
        }));
        const pages = extraFirst ? [...own, ...kept] : [...kept, ...own];
        return [target, { ...emptyDocument(), pages }];
      },
    ),
);

it.prop([pairArb], { numRuns: 200 })(
  'rebasing diff(empty, target) onto a page-only document is diff(that document, target), after a structured clone',
  ([target, fresh]) => {
    const fromEmpty = structuredClone(diff(emptyDocument(), target));
    expect(rebaseOntoFreshDocument(fromEmpty, fresh)).toStrictEqual(
      diff(fresh, target),
    );
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([parsedDocumentArb], { numRuns: 100 })(
  "a parsed design's patch survives a structured clone with nothing lost, prototypes included",
  (target) => {
    const patch = diff(emptyDocument(), target);
    expect(structuredClone(patch)).toStrictEqual(patch);
  },
  PROPERTY_TIMEOUT_MS,
);
