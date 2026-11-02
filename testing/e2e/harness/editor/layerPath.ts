import type {
  LayerWindow,
  LayerWindowRow,
} from '../../services/nativeRuntime/layerWindow.ts';
export interface LayerWindowAdapter {
  readWindow(): Promise<LayerWindow>;
  /** The scrolling UI operation may return its own freshly observed window. */
  scrollTo(offset: number): Promise<LayerWindow | void>;
}
type PathRow = Pick<
  LayerWindowRow,
  'name' | 'level' | 'position' | 'setSize' | 'expanded'
>;
type Anchor = Readonly<{ row: PathRow; offset: number }>;
type Candidate = Readonly<{
  path: readonly string[];
  anchors: readonly Anchor[];
}>;
export interface LayerPathResolution {
  readonly kind: 'found' | 'expand';
  readonly path: readonly string[];
  readonly row: PathRow;
}
// Scans public UI windows only; no selection, expansion or retained elements.
export class ResolutionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ResolutionError';
  }
}

function fail(code: string, message: string): never {
  throw new ResolutionError(code, message);
}
const sameRow = (a: PathRow, b: PathRow) =>
  a.name === b.name &&
  a.level === b.level &&
  a.position === b.position &&
  a.setSize === b.setSize &&
  a.expanded === b.expanded;
const copyRow = ({
  name,
  level,
  position,
  setSize,
  expanded,
}: PathRow): PathRow => ({ name, level, position, setSize, expanded });
const isPrefix = (prefix: readonly string[], path: readonly string[]) =>
  prefix.length <= path.length &&
  prefix.every((name, index) => name === path[index]);

/**
 * Adapter: readWindow() -> {scrollTop,clientHeight,scrollHeight,rows:[
 *   {name,level,position,setSize,expanded?:boolean}
 * ]}; scrollTo(offset) -> Promise<void>. Positions are the UI's GLOBAL flat
 * ordinals (the current Layers contract), not sibling-relative ARIA positions.
 * Calls must resolve; a transport timeout belongs to the adapter.
 */
interface LayerPathOptions {
  readonly maxWindows?: number;
  readonly readAttempts?: number;
}

/** Resolve one path and restore the window containing its actionable row. */
export async function resolveLayerPath(
  adapter: LayerWindowAdapter,
  path: readonly string[],
  options: LayerPathOptions = {},
): Promise<LayerPathResolution> {
  return (await resolveLayerPaths(adapter, [path], options))[0]!;
}

/** One call-owned scan resolves a set of logical paths. Every returned lineage
 * is re-observed; batch results carry metadata, never mounted controls or Y.
 * Physical callers use the single-path facade to restore their target window. */
export async function resolveLayerPaths(
  adapter: LayerWindowAdapter,
  paths: readonly (readonly string[])[],
  { maxWindows = 2000, readAttempts = 3 }: LayerPathOptions = {},
): Promise<readonly LayerPathResolution[]> {
  if (!Array.isArray(paths)) fail('INVALID_PATH', 'Expected an array of paths');
  for (const path of paths) {
    if (
      !Array.isArray(path) ||
      path.length === 0 ||
      path.some((name) => typeof name !== 'string' || name.trim() === '')
    )
      fail('INVALID_PATH', 'Expected a nonempty path of nonempty names');
  }
  if (
    !Number.isSafeInteger(maxWindows) ||
    maxWindows < 1 ||
    !Number.isSafeInteger(readAttempts) ||
    readAttempts < 1
  )
    fail(
      'INVALID_LIMIT',
      'Scan and observation limits must be positive integers',
    );
  if (paths.length === 0) return [];
  const queries = paths.map<{
    path: readonly string[];
    found: Candidate[];
    blocked: Candidate[];
  }>((path) => ({
    path: [...path],
    found: [],
    blocked: [],
  }));

  const validate = (window: LayerWindow) => {
    if (
      !window ||
      !Number.isFinite(window.scrollTop) ||
      window.scrollTop < 0 ||
      !Number.isFinite(window.clientHeight) ||
      window.clientHeight <= 0 ||
      !Number.isFinite(window.scrollHeight) ||
      window.scrollHeight < window.clientHeight ||
      !Array.isArray(window.rows)
    )
      fail('INVALID_WINDOW', 'Expected finite scroll metrics and a row array');
    let previous = 0;
    for (const row of window.rows) {
      if (
        typeof row.name !== 'string' ||
        !Number.isSafeInteger(row.level) ||
        row.level < 1 ||
        !Number.isSafeInteger(row.position) ||
        row.position < 1 ||
        !Number.isSafeInteger(row.setSize) ||
        row.setSize < row.position ||
        (row.expanded !== null && typeof row.expanded !== 'boolean')
      )
        fail(
          'INVALID_ROW',
          'Expected public row name, level and global ordinal',
        );
      if (previous && row.position !== previous + 1)
        fail(
          'WINDOW_GAP',
          'Mounted rows must form an ordered contiguous window',
        );
      previous = row.position;
    }
    return window;
  };

  const first = await adapter.scrollTo(0);
  let window: LayerWindow | undefined;
  let lastStart: LayerWindow | undefined;
  for (let attempt = 0; attempt < readAttempts; attempt++) {
    window = validate(
      attempt === 0 && first ? first : await adapter.readWindow(),
    );
    lastStart = window;
    if (
      window.scrollTop === 0 &&
      (window.rows[0]?.position === 1 ||
        (window.rows.length === 0 &&
          window.scrollHeight === window.clientHeight))
    )
      break;
    window = undefined;
  }
  if (!window)
    fail(
      'START_NOT_AT_TOP',
      `Could not observe the beginning of Main layers (scroll ${lastStart?.scrollTop}, first ordinal ${lastStart?.rows[0]?.position}, rows ${lastStart?.rows.length})`,
    );
  const size = window.rows[0]?.setSize ?? 0;
  const height = window.clientHeight;
  const extent = window.scrollHeight;
  const seen = new Map<number, PathRow>(); // Per-call overlap evidence, discarded on return.
  const stack: Anchor[] = [];

  const check = (next: LayerWindow): LayerWindow => {
    validate(next);
    if (next.clientHeight !== height)
      fail(
        'VIEWPORT_CHANGED',
        'Main layers viewport resized during resolution',
      );
    if (
      next.scrollHeight !== extent ||
      next.rows.some((row) => row.setSize !== size)
    )
      fail('STRUCTURE_CHANGED', 'Main layers size changed during resolution');
    for (const row of next.rows) {
      const prior = seen.get(row.position);
      if (prior && !sameRow(prior, row))
        fail(
          'STRUCTURE_CHANGED',
          `Observed row ${row.position} changed during resolution`,
        );
    }
    return next;
  };

  for (let pass = 0; ; pass++) {
    if (pass >= maxWindows)
      fail('SCAN_LIMIT', `Exceeded ${maxWindows} scan windows`);
    check(window);
    for (const row of window.rows) {
      if (seen.has(row.position)) continue;
      if (row.position !== seen.size + 1)
        fail(
          'WINDOW_GAP',
          `Expected row ${seen.size + 1}, observed ${row.position}`,
        );
      if (row.level > stack.length + 1)
        fail(
          'INVALID_HIERARCHY',
          `Row ${row.position} skips an ancestor level`,
        );
      seen.set(row.position, copyRow(row));
      stack.length = row.level - 1;
      stack.push({ row: copyRow(row), offset: window.scrollTop });
      const names = stack.map((anchor) => anchor.row.name);
      for (const query of queries) {
        if (!isPrefix(names, query.path)) continue;
        const candidate = { path: names, anchors: [...stack] };
        if (stack.length === query.path.length) query.found.push(candidate);
        else if (row.expanded === false) query.blocked.push(candidate);
      }
    }
    for (const query of queries)
      if (query.found.length > 1)
        fail(
          'AMBIGUOUS_PATH',
          `Multiple visible rows have path ${JSON.stringify(query.path)}`,
        );
    if (seen.size === size) break;
    const nextOffset = window.nextScrollTop ?? window.scrollTop;
    if (nextOffset <= window.scrollTop) {
      // Native scroll metrics can reach the end before React mounts the last
      // virtual row. Apply the existing observation budget at this boundary too.
      let completedWindow: LayerWindow | undefined;
      for (let attempt = 0; attempt < readAttempts; attempt++) {
        const observed = check(await adapter.readWindow());
        if ((observed.rows.at(-1)?.position ?? 0) > seen.size) {
          completedWindow = observed;
          break;
        }
      }
      if (completedWindow) {
        window = completedWindow;
        continue;
      }
      fail(
        'INCOMPLETE_TREE',
        `Reached scroll end after only ${seen.size} of ${size} rows`,
      );
    }
    const oldTop = window.scrollTop;
    const scrolled = await adapter.scrollTo(nextOffset);
    let next: LayerWindow = window;
    for (let attempt = 0; attempt < readAttempts; attempt++) {
      next = check(
        attempt === 0 && scrolled ? scrolled : await adapter.readWindow(),
      );
      if ((next.rows.at(-1)?.position ?? 0) > seen.size) break;
      if (attempt === readAttempts - 1 && next.scrollTop <= oldTop)
        fail(
          'SCROLL_NO_PROGRESS',
          `Scroll did not advance after ${readAttempts} observations`,
        );
      // Advancing less than a row can legitimately keep the mounted window.
      // A permanently stale window still reaches INCOMPLETE_TREE or SCAN_LIMIT.
    }
    window = next;
  }

  const candidates = queries.map<{
    candidate: Candidate;
    kind: LayerPathResolution['kind'];
  }>(({ path, found, blocked }) => {
    // A collapsed competing prefix might hide another exact match. Reveal it
    // before claiming uniqueness, even when one complete match is visible.
    if (blocked.length > 1)
      fail(
        'AMBIGUOUS_PREFIX',
        'Multiple collapsed prefixes could contain the requested path',
      );
    const candidate = blocked[0] ?? found[0];
    if (!candidate)
      fail(
        'NOT_FOUND',
        `No visible path or collapsed prefix for ${JSON.stringify(path)}`,
      );
    return { candidate, kind: blocked.length ? 'expand' : 'found' };
  });

  // Shared ancestors and paths can occupy the same observed window. Validate
  // that window once per call, including every anchor it established.
  const anchorsByOffset = new Map<number, Set<number>>();
  for (const { candidate } of candidates) {
    for (const anchor of candidate.anchors) {
      let rows = anchorsByOffset.get(anchor.offset);
      if (!rows) anchorsByOffset.set(anchor.offset, (rows = new Set()));
      rows.add(anchor.row.position);
    }
  }
  for (const [offset, anchors] of anchorsByOffset) {
    const restored = await adapter.scrollTo(offset);
    let confirmed = false;
    for (let attempt = 0; attempt < readAttempts; attempt++) {
      const current = check(
        attempt === 0 && restored ? restored : await adapter.readWindow(),
      );
      if (
        current.scrollTop === offset &&
        [...anchors].every((position) =>
          current.rows.some((row) => row.position === position),
        )
      ) {
        confirmed = true;
        break;
      }
    }
    if (!confirmed)
      fail(
        'ROW_NOT_RESTORED',
        `Could not restore the window containing rows ${[...anchors].join(', ')}`,
      );
  }
  return candidates.map(({ candidate, kind }) => ({
    kind,
    path: [...candidate.path],
    row: copyRow(candidate.anchors.at(-1)!.row),
  }));
}
