import type { ContextElement } from './contextIndex';

/** Descriptive local evidence, never a rule for choosing or excluding actions. */
export function describeDesignConventions(
  entries: readonly ContextElement[],
  selectedIds: readonly string[],
) {
  const selected = new Set(selectedIds);
  const parents = new Set<string | null>();
  for (const entry of entries) {
    if (!selected.has(entry.id)) continue;
    parents.add(entry.parentId);
    if (entry.childCount) parents.add(entry.id);
  }
  const scopeIds = [...parents].slice(0, 4);
  const scopes = scopeIds.map((parentId) => {
    const all = entries.filter((entry) => entry.parentId === parentId);
    const members = all.slice(0, 48);
    const properties = ['radius', 'style:typography', 'style:effects'] as const;
    const values = properties.map((property) => {
      const alternatives = new Map<
        string,
        { value: unknown; count: number; exampleIds: string[] }
      >();
      for (const entry of members) {
        const value =
          property === 'radius'
            ? (entry.radiusSource ?? entry.radius)
            : entry.styles[property];
        if (value === undefined || value === null) continue;
        const key = JSON.stringify(value);
        const alternative = alternatives.get(key) ?? {
          value: key.length > 160 ? `${key.slice(0, 160)}… (truncated)` : value,
          count: 0,
          exampleIds: [],
        };
        alternative.count++;
        if (alternative.exampleIds.length < 3)
          alternative.exampleIds.push(entry.id);
        alternatives.set(key, alternative);
      }
      return {
        property,
        alternatives: [...alternatives.values()].slice(0, 6),
        omittedValues: Math.max(0, alternatives.size - 6),
      };
    });
    const gaps: { axis: 'x' | 'y'; from: string; to: string; value: number }[] =
      [];
    for (const axis of ['x', 'y'] as const) {
      const size = axis === 'x' ? 'width' : 'height';
      const cross = axis === 'x' ? 'y' : 'x';
      const ordered = [...members].sort((a, b) => a[axis] - b[axis]);
      for (let index = 1; index < ordered.length && gaps.length < 8; index++) {
        const a = ordered[index - 1]!,
          b = ordered[index]!;
        const gap = b[axis] - (a[axis] + a[size]);
        if (
          Number.isFinite(gap) &&
          gap >= 0 &&
          Math.abs(a[cross] - b[cross]) < 0.5
        )
          gaps.push({ axis, from: a.id, to: b.id, value: gap });
      }
    }
    return {
      parentId,
      sampledMembers: members.length,
      omittedMembers: all.length - members.length,
      values,
      measuredGaps: gaps,
    };
  });
  // A summary must not crowd out current state and workflow evidence.
  const encoder = new TextEncoder();
  while (scopes.length && encoder.encode(JSON.stringify(scopes)).length > 6000)
    scopes.pop();
  return {
    interpretation:
      'Observed alternatives in local parent scopes, not universal rules. Counts do not establish relevance; compare element roles, explicit exceptions and the current activity. Gaps are measured geometry, not inferred layout constraints.',
    scopes,
    omittedScopes: parents.size - scopes.length,
  };
}
