// Which files of a project are its sources: the one rule every host reads a
// project by (the app's local helper, the `crystal` command line), so a
// project maps the same wherever it is opened.

/** Directories that hold what a project produced or installed, never its sources. */
export const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.vinext',
  '.wrangler',
  '.turbo',
  '.vite',
  '.svelte-kit',
  '.cache',
  '.nuxt',
  '.output',
  'coverage',
  'DerivedData',
  '.build',
  'Pods',
  'target',
]);

const SOURCE_EXTENSIONS =
  /\.(tsx?|jsx?|mjs|cjs|css|scss|svelte|vue|html?|svg|swift|kt|kts|dart|rs|go|java|json|crystal)$/i;

/** Written by a package manager: large, and no value in them is one a person set. */
const LOCK_FILE = /(?:^|[\\/])(?:.*[-.]lock|npm-shrinkwrap)\.json$/i;

/** Whether a file of this name can be a source (by its extension; a lock file is not one). */
export function isSourceFile(name: string): boolean {
  return SOURCE_EXTENSIONS.test(name) && !LOCK_FILE.test(name);
}

function sourcePriority(path: string): number {
  if (/(?:^|\/)package\.json$/.test(path) || path.startsWith('.crystal/'))
    return 0;
  if (
    /(?:^|\/)(?:routes|pages|app)\//.test(path) &&
    /\.(?:[jt]sx?|vue|svelte)$/.test(path)
  )
    return 1;
  if (
    /(?:^|\/)(?:[Aa]pp|main|index|router)\.[jt]sx?$/.test(path) ||
    /\.(?:css|scss|svelte|vue|jsx|tsx)$/.test(path) ||
    /(?:^|\/)index\.html?$/.test(path)
  )
    return 2;
  if (/(?:^|\/)src\//.test(path)) return 3;
  return 4;
}

/** Spend a bounded read on application entry points and their UI before ancillary sources. */
export function selectProjectSources<T extends { path: string; size: number }>(
  candidates: readonly T[],
  limits: { files: number; fileBytes: number; totalBytes: number },
) {
  const readable = candidates.filter((file) => file.size <= limits.fileBytes);
  if (
    readable.length <= limits.files &&
    readable.reduce((bytes, file) => bytes + file.size, 0) <= limits.totalBytes
  ) {
    return {
      selected: readable,
      truncated: readable.length < candidates.length,
    };
  }
  let bytes = 0;
  const selected: T[] = [];
  const ordered = readable.map((file) => ({
    file,
    priority: sourcePriority(file.path),
  }));
  ordered.sort(
    (a, b) =>
      a.priority - b.priority ||
      (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0),
  );
  for (const { file } of ordered) {
    if (selected.length === limits.files) break;
    if (bytes + file.size > limits.totalBytes) continue;
    selected.push(file);
    bytes += file.size;
  }
  return { selected, truncated: selected.length < candidates.length };
}
