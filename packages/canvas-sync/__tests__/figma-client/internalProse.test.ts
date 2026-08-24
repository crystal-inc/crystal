/**
 * Taking the registry's prose out of the artifact that ships to strangers.
 *
 * The snippets below are shapes lifted from a real built bundle rather than
 * invented, because the thing being matched is minified output and the risk
 * worth testing is a regular expression that is right about the tidy case and
 * wrong about the real one — a note containing a quote, a row using the other
 * quote style, a note sitting between two rows it must not disturb.
 *
 * Tested here rather than by building an artifact: the build takes real time and
 * this is a pure string function, so a test that built one would be slower and
 * would prove less about the edges. What the build itself checks is different
 * and belongs there — that nothing forbidden survives in the file it just wrote.
 */

import { describe, expect, it } from 'vitest';
import { countOccurrences, stripInternalProse } from '../../figma-client/internalProse';

/** One descriptor row, in the shape the bundler emits. */
const ROW =
  'async:!1,hosts:w({figma:"map",crystal:"map",penpot:"map"}),note:"uniform AND per-corner"';

describe('stripping internal prose from a public bundle', () => {
  it('empties a note and leaves the row around it alone', () => {
    const { code, notesEmptied } = stripInternalProse(ROW);

    expect(notesEmptied).toBe(1);
    expect(code).toBe('async:!1,hosts:w({figma:"map",crystal:"map",penpot:"map"}),note:""');
  });

  it('takes the internal codename and the competing tool out of the prose', () => {
    const bundle =
      'note:"crystal has no mask model, so a masked node has no faithful neutral target on any host",'
      + 'note:"Penpot exposes no faithful two-point line primitive"';
    const { code } = stripInternalProse(bundle);

    expect(countOccurrences(code, 'crystal')).toBe(0);
    expect(countOccurrences(code, 'Penpot')).toBe(0);
  });

  it('takes an internal ticket id out, which is the one thing the build refuses to ship', () => {
    const bundle = 'note:"REMOVING one is refused there, a CRY-157 scope decision rather than a platform limit"';

    expect(countOccurrences(stripInternalProse(bundle).code, 'CRY-')).toBe(0);
  });

  it('leaves the host columns exactly as they are, because they are the registry', () => {
    // The counts that REMAIN are the point of this case. Those keys are what the
    // artifact reads to know what can cross, and a bundle shipping a different
    // registry from the source would be the second opinion the registry exists
    // to prevent. They are also structural keys rather than prose: nobody reads
    // `penpot:"map"` as a sentence about a competing product.
    const { code } = stripInternalProse(ROW);

    expect(countOccurrences(code, 'crystal:"map"')).toBe(1);
    expect(countOccurrences(code, 'penpot:"map"')).toBe(1);
  });

  it('matches a note whole when it contains an escaped quote', () => {
    // The failure worth spending a character class on: cutting at the first
    // escape would leave a dangling literal and a bundle that does not parse.
    const bundle = String.raw`{note:"a \"faithful\" mapping",targetKinds:["frame"]}`;
    const { code } = stripInternalProse(bundle);

    expect(code).toBe('{note:"",targetKinds:["frame"]}');
  });

  it('handles the row that uses the other quote style', () => {
    const bundle = `{note:'linear-dodge reads as a plain add',hosts:1}`;

    expect(stripInternalProse(bundle).code).toBe('{note:"",hosts:1}');
  });

  it('does not count an already-empty note as work it did', () => {
    // The build prints this number. A report that counted no-ops would claim
    // work nobody did, which is how a strip that silently stopped matching
    // anything would go on looking healthy.
    const { notesEmptied, bytesRemoved } = stripInternalProse('{note:"",a:1}');

    expect(notesEmptied).toBe(0);
    expect(bytesRemoved).toBe(0);
  });

  it('leaves a bundle with no notes byte-identical', () => {
    const bundle = 'var a=1;function b(){return"note: not a property"}';

    expect(stripInternalProse(bundle).code).toBe(bundle);
  });

  it('counts a token literally, so regex punctuation is not a pattern', () => {
    expect(countOccurrences('CRY-157 and CRY-168', 'CRY-')).toBe(2);
    expect(countOccurrences('a.b.c', '.')).toBe(2);
    expect(countOccurrences('aaaa', 'aa')).toBe(2);
    expect(countOccurrences('anything', '')).toBe(0);
  });
});
