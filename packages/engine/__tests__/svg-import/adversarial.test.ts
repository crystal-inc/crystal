import { describe, expect, it } from 'vitest';
import { parseSvg, MAX_SVG_NESTING_DEPTH } from '../../src/svg-import/parseSvg';
import type { BaseNode } from '../../src/nodes/types';

/**
 * Adversarial / oversized SVG + CSS inputs. Every case must FAIL GRACEFULLY —
 * a clean typed error, a bounded result, or a skip-report entry — never a
 * crash, hang, unbounded allocation, or OOM. Malicious markup does not abort
 * the boundary uncontrollably; it is rejected or bounded at `parseSvg`.
 */

/** Iteratively count every node in a parser-emitted transient `_children` tree. */
function countNodes(root: BaseNode): number {
  let n = 0;
  const stack: BaseNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    n += 1;
    const kids = (node as { _children?: BaseNode[] })._children ?? [];
    for (const k of kids) stack.push(k);
  }
  return n;
}

describe('parseSvg — adversarial inputs', () => {
  it('does NOT expand XML entities (billion-laughs stays bounded, no OOM)', async () => {
    // A classic entity-expansion bomb: &lol9; would expand to ~10^9 "lol" if the
    // parser processed internal DTD entities. svgson (xml-reader) does not expand
    // custom entities, so `&lol9;` stays literal text — bounded output, no OOM.
    // This is a REGRESSION GUARD: the input is already safe.
    const entities = `<!DOCTYPE lolz [
      <!ENTITY lol "lol">
      <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
      <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
      <!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">
      <!ENTITY lol5 "&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;">
      <!ENTITY lol6 "&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;">
      <!ENTITY lol7 "&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;">
      <!ENTITY lol8 "&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;">
      <!ENTITY lol9 "&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;">
    ]>`;
    const svg = `<?xml version="1.0"?>${entities}<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>&lol9;</text></svg>`;

    const { tree } = await parseSvg(svg);

    // If entities had expanded, the process would have OOM'd before returning.
    // Reaching here with a tiny tree proves the input was bounded.
    expect(countNodes(tree)).toBeLessThan(50);
  });

  it('rejects deeply-nested groups with a clean typed error, not a stack overflow', async () => {
    // Well beyond MAX_SVG_NESTING_DEPTH: without the cap the recursive walk /
    // relocalize passes overflow the native call stack with an uncontrolled
    // RangeError. HARDENED: the depth guard rejects it up-front with a clean
    // message that names the cap.
    const depth = MAX_SVG_NESTING_DEPTH + 200;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${'<g>'.repeat(depth)}<rect width="5" height="5"/>${'</g>'.repeat(depth)}</svg>`;

    await expect(parseSvg(svg)).rejects.toThrow(/nesting too deep/i);
    // Specifically NOT the raw stack-overflow crash.
    await expect(parseSvg(svg)).rejects.not.toThrow(/call stack/i);
  });

  it('still parses a legitimately deep (within-cap) document', async () => {
    // Real content nests only a few dozen levels; a modestly deep tree well
    // within the cap must keep working (the cap does not reject valid SVGs).
    const depth = 100;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${'<g>'.repeat(depth)}<rect width="5" height="5"/>${'</g>'.repeat(depth)}</svg>`;

    const { tree } = await parseSvg(svg);
    expect(tree.type).toBe('frame');
    // The rect survived at the bottom of the nesting.
    expect(countNodes(tree)).toBeGreaterThan(1);
  });

  it('parses a huge <style> block without hanging and keeps importing', async () => {
    // ~2.4 MB of CSS. css-tree parses it in bounded (linear) time; the import
    // continues and the referenced rect still imports. REGRESSION GUARD.
    const decls = Array.from(
      { length: 50_000 },
      (_, i) => `.c${i}{fill:#f00;stroke:#00f;stroke-width:${i}}`,
    ).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><style>${decls}</style><rect class="c0" width="5" height="5"/></svg>`;

    const { tree } = await parseSvg(svg);
    // Import continued past the giant stylesheet: the rect became a path node.
    expect(countNodes(tree)).toBeGreaterThan(1);
  });

  it('handles a pathologically long single selector/value without crashing', async () => {
    // A 200k-char class selector + a 200k-char declaration value. css-tree is
    // robust to these — bounded parse, import continues. REGRESSION GUARD.
    const bigSel = '.' + 'a'.repeat(200_000);
    const bigVal = 'stroke-width:' + '9'.repeat(200_000);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><style>${bigSel}{${bigVal}}</style><rect width="5" height="5"/></svg>`;

    const { tree } = await parseSvg(svg);
    expect(countNodes(tree)).toBeGreaterThan(1);
  });

  it('bounds <use> reference cycles instead of recursing forever', async () => {
    // a → b → a is a reference cycle. The `resolvingRefs` guard breaks it and
    // reports a broken ref rather than recursing without end. REGRESSION GUARD.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">
      <defs>
        <g id="a"><use href="#b"/></g>
        <g id="b"><use href="#a"/></g>
      </defs>
      <use href="#a"/>
    </svg>`;

    const { skipReport } = await parseSvg(svg);
    expect(skipReport.skipped.some((e) => e.kind === 'use-broken-ref')).toBe(
      true,
    );
  });
});
