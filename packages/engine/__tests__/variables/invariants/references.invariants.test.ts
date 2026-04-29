/**
 * Property-based invariants for source/references.
 *
 * Properties under test:
 *   - containsReference ⇔ findReferences().length > 0
 *   - asPureReference ⇒ findReferences().length === 1
 *   - replaceReference(s, p, p) === s                   (identity)
 *   - replaceReference is reversible when paths don't overlap
 *   - substituteReferences(s, identity-by-name) erases the wrapper but keeps non-ref text
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import {
  findReferences,
  containsReference,
  asPureReference,
  replaceReference,
  substituteReferences,
} from '../../../src/variables/source/references';
import { arbPath, arbReferenceForm, arbExpression } from './_arbitraries';

const arbAnySource = fc.oneof(
  arbReferenceForm,
  arbExpression,
  fc.constantFrom('plain text', '42', 'rgba(255, 0, 0, 0.5)', ''),
);

describe('references invariants', () => {
  it.prop([arbAnySource])(
    'containsReference ⇔ findReferences(s).length > 0',
    (s) => {
      expect(containsReference(s)).toBe(findReferences(s).length > 0);
    },
  );

  it.prop([arbAnySource])(
    'asPureReference returning a path implies exactly one reference',
    (s) => {
      const pure = asPureReference(s);
      if (pure !== null) {
        expect(findReferences(s)).toEqual([pure]);
      }
    },
  );

  it.prop([arbAnySource, arbPath])(
    'replaceReference(s, p, p) === s — identity',
    (s, p) => {
      expect(replaceReference(s, p, p)).toBe(s);
    },
  );

  it.prop([arbReferenceForm, arbPath])(
    'replaceReference is reversible (single-ref source, fresh new path)',
    (sourceWrapper, newPath) => {
      // Extract the original path from the wrapper
      const refs = findReferences(sourceWrapper);
      fc.pre(refs.length === 1);
      const oldPath = refs[0]!;
      fc.pre(oldPath !== newPath);
      // Skip when newPath would already appear inside the source — keeps the
      // round-trip well-defined for paths that aren't mere prefixes/suffixes
      fc.pre(!sourceWrapper.includes(newPath));

      const renamed = replaceReference(sourceWrapper, oldPath, newPath);
      const restored = replaceReference(renamed, newPath, oldPath);
      expect(restored).toBe(sourceWrapper);
    },
  );

  it.prop([arbAnySource])(
    'substituteReferences sees the same paths findReferences returns',
    (s) => {
      const seen: string[] = [];
      substituteReferences(s, (p) => {
        seen.push(p);
        return '';
      });
      expect(seen).toEqual(findReferences(s));
    },
  );

  it.prop([arbAnySource])(
    'substituteReferences with identity-by-bare-path strips wrappers',
    (s) => {
      // Replace each {p} or $p with p (the bare path).
      const stripped = substituteReferences(s, (p) => p);
      // After stripping, no brace or $-prefixed reference should remain
      expect(containsReference(stripped)).toBe(false);
    },
  );
});
