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
 *
 * `tag` is the picked element's lower-cased tag name (as the picker reports it, at most 32
 * characters). When given, an element of another tag is not the one the user picked — the page
 * has drifted structurally since — so it is refused rather than captured.
 *
 * `selector`, instead of `path`, is any CSS selector; its first match in `<body>` is the root.
 */
export function resolveCaptureRoot({
  path = '',
  selector: css,
  key,
  tag,
}: {
  path?: string;
  selector?: string;
  key: string;
  tag?: string;
}): boolean {
  const body = document.body;
  if (!body) return false;
  const selector = path.trim();
  let found: Element | null = null;
  // A CSS selector names the first element it matches in `<body>`, `<body>` itself included.
  if (css !== undefined) {
    try {
      found = body.matches(css) ? body : body.querySelector(css);
    } catch {
      return false; // not a selector at all
    }
  } else if (!selector) found = body;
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
  if (tag !== undefined && found.tagName.toLowerCase().slice(0, 32) !== tag)
    return false;
  (globalThis as unknown as Record<string, unknown>)[key] = found;
  return true;
}
