/** Public, rendered Layers UI only. No scene identifiers or editor actions. */
export interface LayerWindowRow {
  readonly name: string;
  readonly level: number;
  readonly position: number;
  readonly setSize: number;
  readonly expanded: boolean | null;
  readonly selected: boolean;
  readonly disclosure: Readonly<{ x: number; y: number }> | null;
}
export interface LayerWindow {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
  /** UI-derived offset, retaining the last visible row as overlap. */
  readonly nextScrollTop: number | null;
  readonly rows: readonly LayerWindowRow[];
}
export interface LayerWindowRequest {
  readonly treeName: string;
  readonly scrollTop: number | null;
  /** Align a mounted row with the top and reveal its disclosure horizontally. */
  readonly alignPosition: number | null;
}
export interface LayerWindowResult {
  readonly kind: 'layer-window';
  readonly treeName: string;
  readonly window: LayerWindow;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid layer window protocol: expected object');
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    throw new Error(
      'Invalid layer window protocol: unexpected or missing fields',
    );
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new Error(
      'Invalid layer window protocol: expected finite nonnegative number',
    );
  return value;
}
function ordinal(value: unknown): number {
  const result = number(value);
  if (!Number.isSafeInteger(result) || result < 1)
    throw new Error('Invalid layer window protocol: expected positive ordinal');
  return result;
}
function name(value: unknown): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error('Invalid layer window protocol: expected accessible name');
  return value;
}
export function parseLayerWindowRequest(value: unknown): LayerWindowRequest {
  const v = object(value);
  exact(v, ['treeName', 'scrollTop', 'alignPosition']);
  if (v.scrollTop !== null && v.alignPosition !== null)
    throw new Error(
      'Invalid layer window protocol: choose one scroll operation',
    );
  return {
    treeName: name(v.treeName),
    scrollTop: v.scrollTop === null ? null : number(v.scrollTop),
    alignPosition: v.alignPosition === null ? null : ordinal(v.alignPosition),
  };
}
export function parseLayerWindowResult(value: unknown): LayerWindowResult {
  const v = object(value);
  exact(v, ['kind', 'treeName', 'window']);
  if (v.kind !== 'layer-window')
    throw new Error('Invalid layer window result kind');
  const w = object(v.window);
  exact(w, [
    'scrollTop',
    'clientHeight',
    'scrollHeight',
    'nextScrollTop',
    'rows',
  ]);
  if (!Array.isArray(w.rows)) throw new Error('Invalid layer window rows');
  const rows = Array.from(w.rows, (value): LayerWindowRow => {
    const r = object(value);
    exact(r, [
      'name',
      'level',
      'position',
      'setSize',
      'expanded',
      'selected',
      'disclosure',
    ]);
    if (r.expanded !== null && typeof r.expanded !== 'boolean')
      throw new Error('Invalid layer window expanded state');
    if (typeof r.selected !== 'boolean')
      throw new Error('Invalid layer window selected state');
    let disclosure = null;
    if (r.disclosure !== null) {
      const point = object(r.disclosure);
      exact(point, ['x', 'y']);
      const x = number(point.x),
        y = number(point.y);
      if (x > 1 || y > 1)
        throw new Error('Invalid layer disclosure relative point');
      disclosure = { x, y };
    }
    return {
      name: name(r.name),
      level: ordinal(r.level),
      position: ordinal(r.position),
      setSize: ordinal(r.setSize),
      expanded: r.expanded,
      selected: r.selected,
      disclosure,
    };
  });
  return {
    kind: 'layer-window',
    treeName: name(v.treeName),
    window: {
      scrollTop: number(w.scrollTop),
      clientHeight: number(w.clientHeight),
      scrollHeight: number(w.scrollHeight),
      nextScrollTop: w.nextScrollTop === null ? null : number(w.nextScrollTop),
      rows,
    },
  };
}

/** Fixed page operation shared by browser execution and native direct eval. */
export const LAYER_WINDOW_BODY = String.raw`
if (__operation === "layer-window") {
  if (!__payload || typeof __payload.treeName !== "string" || !__payload.treeName.trim())
    throw new Error("Layer window requires a named tree");
  const trees = Array.from(document.querySelectorAll('[role="tree"][aria-label]'))
    .filter((tree) => tree.getAttribute("aria-label") === __payload.treeName);
  if (trees.length !== 1) throw new Error("Expected exactly one named layer tree");
  const tree = trees[0];
  const port = () => {
    const bounds = tree.getBoundingClientRect();
    return { top: bounds.top + tree.clientTop, bottom: bounds.top + tree.clientTop + tree.clientHeight,
      left: bounds.left + tree.clientLeft, right: bounds.left + tree.clientLeft + tree.clientWidth };
  };
  const controls = () => Array.from(tree.querySelectorAll('[role="treeitem"][aria-posinset]'));
  if (__payload.scrollTop !== null) tree.scrollTo({ top: __payload.scrollTop, behavior: "instant" });
  if (__payload.alignPosition !== null) {
    const row = controls().find((row) => Number(row.getAttribute("aria-posinset")) === __payload.alignPosition);
    if (!row) throw new Error("Layer ordinal is not mounted for alignment");
    const viewport = port();
    const disclosure = row.getAttribute("aria-expanded") === null ? null
      : row.querySelector(':scope > span:last-child > span:last-child');
    const bounds = disclosure?.getBoundingClientRect();
    let left = tree.scrollLeft;
    if (bounds && bounds.width > 0) {
      if (bounds.left < viewport.left) left += bounds.left - viewport.left - 1;
      else if (bounds.right > viewport.right) left += bounds.right - viewport.right + 1;
    }
    left = Math.max(0, Math.min(left, Math.max(0, tree.scrollWidth - tree.clientWidth)));
    tree.scrollTo({ top: tree.scrollTop + row.getBoundingClientRect().top - viewport.top, left, behavior: "instant" });
  }
  const viewport = port();
  const mounted = controls().map((row) => ({ row, rect: row.getBoundingClientRect() }));
  if (mounted.length && mounted.every(({ rect }) => rect.height > tree.clientHeight))
    throw new Error("Layers viewport is too small to fully expose a row control");
  // Horizontal overflow is allowed: the control must intersect the named port.
  const visible = mounted.filter(({ rect }) => rect.height > 0 && rect.width > 0 &&
    rect.top >= viewport.top && rect.bottom <= viewport.bottom &&
    rect.right > viewport.left && rect.left < viewport.right);
  const rows = visible.map(({ row, rect }) => {
    const expanded = row.getAttribute("aria-expanded");
    // Existing public disclosure is a pointer-only span at the far edge.
    const disclosure = expanded === null ? null : row.querySelector(':scope > span:last-child > span:last-child');
    const bounds = disclosure?.getBoundingClientRect();
    return { name: row.getAttribute("aria-label"), level: Number(row.getAttribute("aria-level")),
      position: Number(row.getAttribute("aria-posinset")), setSize: Number(row.getAttribute("aria-setsize")),
      expanded: expanded === null ? null : expanded === "true", selected: row.getAttribute("aria-selected") === "true",
      disclosure: bounds && bounds.width > 0 && bounds.height > 0 &&
        bounds.left + bounds.width / 2 >= viewport.left && bounds.left + bounds.width / 2 < viewport.right &&
        bounds.top + bounds.height / 2 >= viewport.top && bounds.top + bounds.height / 2 < viewport.bottom
        ? { x: (bounds.left + bounds.width / 2 - rect.left) / rect.width,
            y: (bounds.top + bounds.height / 2 - rect.top) / rect.height } : null };
  });
  const last = visible.at(-1);
  const next = visible.length > 1 ? last : mounted.find(({ row }) =>
    last && Number(row.getAttribute("aria-posinset")) > Number(last.row.getAttribute("aria-posinset")));
  const nextOffset = next ? Math.min(tree.scrollHeight - tree.clientHeight,
    tree.scrollTop + next.rect.top - viewport.top) : null;
  return { kind: "layer-window", treeName: __payload.treeName, window: {
    scrollTop: tree.scrollTop, clientHeight: tree.clientHeight, scrollHeight: tree.scrollHeight,
    nextScrollTop: nextOffset !== null && nextOffset > tree.scrollTop ? nextOffset : null, rows } };
}
`;
