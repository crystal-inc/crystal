import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The renderer's half of the engine rule in
 * `@repo/engine`'s `__tests__/architecture/canonicalTransform.test.ts`.
 *
 * That rule pins `getRotatedCornersWorld`'s skew parameter as having NO default,
 * which is what makes the compiler visit every call site. A FORWARDING WRAPPER
 * reopens the hole one hop out: `computeContainerLabelLayout` takes the same
 * five box numbers and passes them straight through, so giving its own `skewDeg`
 * a default restores exactly the silence — its callers compile without a skew,
 * the label anchors to the corner of an unsheared box, and the entry point's
 * rule never sees it.
 *
 * This lives HERE, not in the engine suite, on purpose. The engine's
 * architecture test reads `packages/engine/src` and must keep doing so: reaching
 * into a sibling package's source would make the engine suite fail whenever the
 * renderer moves a file. Each package guards its own source; the small amount of
 * shared machinery (read the file, find the signature, look for a default) is
 * not worth a cross-package test utility.
 */

const SRC = join(__dirname, '../../src');

/**
 * Renderer functions that forward a skew ANGLE to the engine's corner
 * projection, and the parameter carrying it. Grows with every new forwarder.
 */
const SKEW_MUST_BE_EXPLICIT: ReadonlyArray<
  readonly [file: string, fn: string, param: string]
> = [
  ['rendering/helpers/containerLabelLayout.ts', 'computeContainerLabelLayout', 'skewDeg'],
];

/** A function's parameter list, parentheses excluded, comments stripped. */
function parameterList(file: string, name: string): string {
  const source = readFileSync(join(SRC, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const at = source.search(
    new RegExp(`^(?:export\\s+)?(?:async\\s+)?function ${name}\\b`, 'm'),
  );
  if (at === -1) {
    throw new Error(
      `${name} no longer exists in ${file}. Update this list to match — never ` +
        'drop the rule to make the test pass.',
    );
  }
  const open = source.indexOf('(', at);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')') {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`Unbalanced parentheses in ${name}'s signature (${file})`);
}

describe('skew stays explicit through the renderer forwarders', () => {
  it.each(SKEW_MUST_BE_EXPLICIT)(
    '%s :: %s() takes %s with no default value',
    (file, fn, param) => {
      const params = parameterList(file, fn);
      expect(params, `${fn} no longer takes a ${param} parameter at all.`).toMatch(
        new RegExp(`\\b${param}\\s*:\\s*number\\b`),
      );
      expect(
        params,
        `${fn}'s ${param} has a default value. It forwards to ` +
          '`getRotatedCornersWorld`, whose own default was removed precisely so ' +
          'no call site can drop a skew silently. A default here puts it back, ' +
          'one hop further out.',
      ).not.toMatch(new RegExp(`\\b${param}\\b[^,)]*=`));
    },
  );
});
