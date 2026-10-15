/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/**
 * Find an element capture's root on the loaded page and park it in `globalThis[key]`, where
 * the DOM snapshot reads it as `rootKey`. Answers whether it was found.
 *
 * `path` is the picker's structural path (`main > section:nth-of-type(2)`, at most six levels
 * up from `<body>`; empty for `<body>` itself). A path of fewer than six parts is complete: it
 * names the element from `<body>` down, and if that child path finds nothing the element is
 * not on this load. Only a six-part path may have been shortened by the picker and no longer
 * start at `<body>`; it is then matched anywhere under `<body>` — and accepted only when
 * exactly one element matches, because guessing between several would capture the wrong one.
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
      if (!found && selector.split(' > ').length >= 6) {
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
