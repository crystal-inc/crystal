// How a project runs, read from the project itself, so opening it in the
// design needs no setup: the script a developer would run (`dev`, else
// `start`) with the package manager the project declares.

/** The command that serves the project, or null when its sources do not say. */
export function previewCommandOf(
  sources: ReadonlyMap<string, string>,
): string | null {
  const text = sources.get('package.json');
  if (!text) return null;
  let pkg: { scripts?: Record<string, unknown>; packageManager?: unknown };
  try {
    pkg = JSON.parse(text) as typeof pkg;
  } catch {
    return null;
  }
  const script = ['dev', 'start'].find(
    (name) => typeof pkg.scripts?.[name] === 'string',
  );
  if (!script) return null;
  const manager =
    typeof pkg.packageManager === 'string'
      ? pkg.packageManager.split('@')[0]
      : '';
  if (manager === 'pnpm' || manager === 'yarn' || manager === 'bun')
    return `${manager} run ${script}`;
  if (sources.has('bun.lock')) return `bun run ${script}`;
  return `npm run ${script}`;
}
