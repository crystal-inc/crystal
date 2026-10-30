/**
 * Self-contained terminal cleanup. Nested offsets and temporary sheets go back before the
 * original document viewport is restored, all in one task. Nothing after that final scroll
 * needs another rendered source frame: the capture's pixels and metadata have already been read.
 */
export function restoreCaptureScrollState({
  stateKey,
  initial,
}: {
  stateKey: string;
  initial: { x: number; y: number };
}): void {
  const state = globalThis as unknown as Record<string, unknown>;
  const entries = state[stateKey] as
    | { el: HTMLElement; left: number; top: number; document: boolean }[]
    | undefined;
  const policyKey = `${stateKey}_policy`;
  const policy = state[policyKey] as
    | { sheet: CSSStyleSheet; roots: Set<Document | ShadowRoot> }
    | undefined;
  const failures: unknown[] = [];
  for (const entry of entries ?? []) {
    if (entry.document) continue;
    try {
      if (
        entry.el.scrollLeft !== entry.left ||
        entry.el.scrollTop !== entry.top
      )
        entry.el.scrollTo({
          left: entry.left,
          top: entry.top,
          behavior: 'instant',
        });
    } catch (error) {
      failures.push(error);
    }
  }
  for (const root of policy?.roots ?? []) {
    try {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter(
        (sheet) => sheet !== policy!.sheet,
      );
    } catch (error) {
      failures.push(error);
    }
  }
  delete state[stateKey];
  delete state[`${stateKey}_roots`];
  delete state[policyKey];
  delete state[`${stateKey}_identity`];
  for (const root of (state[`${stateKey}_componentRoots`] as
    | string[]
    | undefined) ?? [])
    delete state[root];
  delete state[`${stateKey}_componentRoots`];
  try {
    if (scrollX !== initial.x || scrollY !== initial.y)
      scrollTo({ left: initial.x, top: initial.y, behavior: 'instant' });
  } catch (error) {
    failures.push(error);
  }
  if (failures.length)
    throw new AggregateError(failures, 'Capture scroll cleanup failed');
}
