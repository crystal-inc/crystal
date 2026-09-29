const DEFAULT_LIMIT = 20;

/**
 * Completions for a dot-path being typed: the next segment under the typed
 * parent, a group spelled with its trailing dot so picking it keeps typing
 * inside it.
 */
export function tokenNameSuggestions(
  typed: string,
  existingPaths: readonly string[],
  limit = DEFAULT_LIMIT,
): readonly string[] {
  const cut = typed.lastIndexOf('.');
  const parent = cut === -1 ? '' : typed.slice(0, cut);
  const partial = typed.slice(cut + 1).toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const path of existingPaths) {
    if (parent !== '' && !path.startsWith(`${parent}.`)) continue;
    const rest = parent === '' ? path : path.slice(parent.length + 1);
    const [segment = ''] = rest.split('.');
    if (!segment.toLowerCase().startsWith(partial)) continue;
    const isGroup = rest.includes('.');
    const suggestion = `${parent === '' ? '' : `${parent}.`}${segment}${isGroup ? '.' : ''}`;
    if (suggestion === typed || seen.has(suggestion)) continue;
    seen.add(suggestion);
    out.push(suggestion);
    if (out.length === limit) break;
  }
  return out;
}
