/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/**
 * Find an element capture's root on the loaded page and park it in `globalThis[key]`, where
 * the DOM snapshot reads it as `rootKey`. Answers whether it was found.
 *
 * `path` is the picker's structural path (`main > section:nth-of-type(2)`, at most six levels
 * up from `<body>`; empty for `<body>` itself). It is resolved as a child path of `<body>`
 * first. A path the picker had to shorten no longer starts at `<body>`, so it is then matched
 * anywhere under it — and accepted only when exactly one element matches, because guessing
 * between several would capture the wrong element.
 */
export function resolveCaptureRoot({
  path,
  key,
}: {
  path: string;
  key: string;
}): boolean {
  const body = document.body;
  if (!body) return false;
  const selector = path.trim();
  let found: Element | null = null;
  if (!selector) found = body;
  else {
    try {
      found = body.querySelector(`:scope > ${selector}`);
      if (!found) {
        const matches = body.querySelectorAll(selector);
        if (matches.length === 1) found = matches[0]!;
      }
    } catch {
      return false; // not a selector at all
    }
  }
  if (!found) return false;
  (globalThis as unknown as Record<string, unknown>)[key] = found;
  return true;
}
