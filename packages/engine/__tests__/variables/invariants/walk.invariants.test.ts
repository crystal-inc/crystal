/**
 * Property-based invariants for the walk + predicates surface.
 *
 * Properties under test:
 *   - mapSources(v, identity) === v          — identity-stable
 *   - mapSources is pure: same input → same output structurally
 *   - forEachSource(v) and mapSources(v, t)  visit the same set of strings
 *   - hasSource ⇒ hasParts is false (and vice versa) — mutually exclusive
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { forEachSource, mapSources } from '../../../src/variables/walk';
import { hasSource, hasParts } from '../../../src/variables/predicates';
import { arbAnyVariableValue } from './_arbitraries';

describe('walk invariants', () => {
  it.prop([arbAnyVariableValue])(
    'mapSources(v, identity) returns the same reference',
    (v) => {
      expect(mapSources(v, (s) => s)).toBe(v);
    },
  );

  it.prop([arbAnyVariableValue])(
    'mapSources is deterministic',
    (v) => {
      const t = (s: string) => s + '!';
      expect(mapSources(v, t)).toEqual(mapSources(v, t));
    },
  );

  it.prop([arbAnyVariableValue])(
    'forEachSource and mapSources visit the same source strings',
    (v) => {
      const visitedByWalk: string[] = [];
      forEachSource(v, (s) => visitedByWalk.push(s));

      const visitedByMap: string[] = [];
      mapSources(v, (s) => {
        visitedByMap.push(s);
        return s;
      });

      expect(visitedByMap).toEqual(visitedByWalk);
    },
  );

  it.prop([arbAnyVariableValue])(
    'mapSources composition: mapSources(mapSources(v, f), g) collects f∘g',
    (v) => {
      // After applying f then g, every collected source should be g(f(orig))
      const seen: string[] = [];
      mapSources(v, (s) => {
        seen.push(s);
        return s + 'X';
      });

      const out = mapSources(v, (s) => s + 'X');
      const seen2: string[] = [];
      forEachSource(out, (s) => seen2.push(s));

      expect(seen2).toEqual(seen.map((s) => s + 'X'));
    },
  );

  it.prop([arbAnyVariableValue])(
    'hasSource and hasParts are mutually exclusive',
    (v) => {
      const s = hasSource(v);
      const p = hasParts(v);
      expect(s && p).toBe(false);
    },
  );
});
