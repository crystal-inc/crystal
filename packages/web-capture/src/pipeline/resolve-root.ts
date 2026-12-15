/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/**
 * Find an element capture's root on the loaded page and park it in `globalThis[key]`, where
 * the DOM snapshot reads it as `rootKey`. Answers whether it was found: the first element the
 * CSS `selector` matches in `<body>`, `<body>` itself included.
 */
export function resolveCaptureRoot({
  selector,
  key,
}: {
  selector: string;
  key: string;
}): boolean {
  const body = document.body;
  if (!body) return false;
  let found: Element | null;
  try {
    found = body.matches(selector) ? body : body.querySelector(selector);
  } catch {
    return false; // not a selector at all
  }
  if (!found) return false;
  (globalThis as unknown as Record<string, unknown>)[key] = found;
  return true;
}
