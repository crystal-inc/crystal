const scopes = new Set<symbol>();

/** An open property picker owns sampling shortcuts ahead of the global tool. */
export function registerColorSamplingShortcutScope(): () => void {
  const scope = Symbol('color-sampling-shortcuts');
  scopes.add(scope);
  return () => {
    scopes.delete(scope);
  };
}

export function hasColorSamplingShortcutScope(): boolean {
  return scopes.size > 0;
}
