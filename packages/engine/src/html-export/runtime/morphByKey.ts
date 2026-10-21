/**
 * Brings the live `<main>` of an exported document from the markup it last
 * applied (`previous`) to new markup (`next`) by occurrence key, without
 * recreating what did not change: a kept key keeps its element (identity,
 * listeners and page-script state survive), and only the parts of its own
 * markup Crystal changed are written.
 *
 * Two limits are part of the contract:
 * - Identity is kept per container. A key that moves to ANOTHER parent is
 *   removed from the old one and re-created in the new one (reported in both
 *   `removed` and `added`); only a reorder within one parent moves the
 *   element itself.
 * - A node's non-keyed layers (paint layers, `.crystal-text`, the
 *   inner-shadow layer) carry no identity, so they are matched by POSITION on
 *   each side of `.crystal-children`. An element a page script inserts in
 *   front of them shifts that matching; appended elements do not.
 */

export interface MorphResult {
  /** Keys inserted. */
  readonly added: readonly string[];
  /** Keys removed. */
  readonly removed: readonly string[];
  /** Kept keys whose own markup changed. */
  readonly changed: readonly string[];
  /** The subset of `changed` whose `.crystal-text` was replaced. */
  readonly textChanged: readonly string[];
  /**
   * The subset of `changed` rebuilt whole — no trustworthy baseline, or the
   * node gained or lost its `.crystal-variant` — so its element is new and
   * carries the exported outer size, not a solved one.
   */
  readonly rebuilt: readonly string[];
  /**
   * The subset of `changed` whose kept body had a part an entry may hold —
   * a behavior wrapper or its `.crystal-text` — replaced, inserted or
   * removed. Paint layers are Crystal's look: replacing one (a colour edit)
   * is never reported here, so entries on that node keep running.
   */
  readonly partsReplaced: readonly string[];
}

export interface MorphHooks {
  /** Called with an element (keyed node or behavior wrapper) right before it leaves the document. */
  readonly beforeRemove: (element: HTMLElement) => void;
  /**
   * Called once per kept node, with its `.crystal-body`, right before the
   * first of its behavior wrappers or its `.crystal-text` is replaced,
   * inserted or removed. Paint and inner-shadow layers never call it.
   */
  readonly beforePartsChange?: (body: HTMLElement) => void;
  /** Sync the keyed element's own `style` (snapshot documents; a responsive preview owns it otherwise). */
  readonly syncOuterStyle: boolean;
}

const KEY = 'data-crystal-key';
const WRAPPER = 'data-crystal-behavior';

const isElement = (node: Node | null | undefined): node is HTMLElement =>
  node?.nodeType === 1;
const keyOf = (element: Element): string | null =>
  element.classList.contains('crystal-node') ? element.getAttribute(KEY) : null;
const elementChildren = (parent: Element): HTMLElement[] =>
  [...parent.children].filter(isElement);

function childByClass(parent: Element, name: string): HTMLElement | null {
  for (const child of elementChildren(parent))
    if (child.classList.contains(name)) return child;
  return null;
}

/** The structural parts of one keyed node. */
interface Parts {
  readonly body: HTMLElement;
  /** The element holding the paint layers and `.crystal-children`: the body, or its `.crystal-variant`. */
  readonly holder: HTMLElement;
  readonly variant: HTMLElement | null;
  readonly children: HTMLElement;
}

function partsOf(node: HTMLElement): Parts | null {
  const body = childByClass(node, 'crystal-body');
  if (!body) return null;
  const variant = childByClass(body, 'crystal-variant');
  const holder = variant ?? body;
  const children = childByClass(holder, 'crystal-children');
  return children ? { body, holder, variant, children } : null;
}

const keyedChildren = (container: Element): HTMLElement[] =>
  elementChildren(container).filter((child) => keyOf(child) !== null);
const wrappers = (container: Element): HTMLElement[] =>
  elementChildren(container).filter((child) => child.hasAttribute(WRAPPER));

/**
 * Throws unless every keyed element of `next` is a node with a body and
 * children container, sits directly in `<main>` or a `.crystal-children`, and
 * no key repeats — checked before anything is written.
 */
export function validateMorphTarget(next: HTMLElement): void {
  const seen = new Set<string>();
  for (const element of next.querySelectorAll<HTMLElement>(`[${KEY}]`)) {
    const key = element.getAttribute(KEY)!;
    if (seen.has(key)) throw new Error(`duplicate key ${JSON.stringify(key)}`);
    seen.add(key);
    const parent = element.parentElement;
    if (
      !element.classList.contains('crystal-node') ||
      !parent ||
      (parent !== next && !parent.classList.contains('crystal-children')) ||
      !partsOf(element)
    )
      throw new Error(
        `key ${JSON.stringify(key)} does not match the document structure`,
      );
  }
}

/**
 * The node's own markup: itself without its child nodes, whose membership and
 * order the keyed reconciliation owns (and whose own markup is their own).
 */
function ownMarkup(node: HTMLElement, syncOuterStyle: boolean): HTMLElement {
  // Built without ever cloning a child node's subtree, so comparing one node
  // costs its own markup rather than everything beneath it.
  const reduce = (source: Node): Node => {
    const copy = source.cloneNode(false);
    const containsNodes =
      isElement(source) && source.classList.contains('crystal-children');
    for (const child of source.childNodes) {
      if (containsNodes && isElement(child) && keyOf(child) !== null) continue;
      copy.appendChild(reduce(child));
    }
    return copy;
  };
  const copy = reduce(node) as HTMLElement;
  if (!syncOuterStyle) copy.removeAttribute('style');
  return copy;
}

/** Writes each attribute `previous` and `next` disagree on; leaves the rest as the page has it. */
function syncAttributes(
  live: Element,
  previous: Element,
  next: Element,
  skip: ReadonlySet<string>,
): void {
  const names = new Set<string>();
  for (const attribute of previous.attributes) names.add(attribute.name);
  for (const attribute of next.attributes) names.add(attribute.name);
  for (const name of names) {
    if (skip.has(name)) continue;
    const before = previous.getAttribute(name);
    const after = next.getAttribute(name);
    if (before === after) continue;
    if (after === null) live.removeAttribute(name);
    else live.setAttribute(name, after);
  }
}

interface Context {
  readonly doc: Document;
  readonly hooks: MorphHooks;
  readonly added: string[];
  readonly removed: string[];
  readonly changed: string[];
  readonly textChanged: string[];
  readonly rebuilt: string[];
  readonly partsReplaced: string[];
}

const fresh = (ctx: Context, element: HTMLElement): HTMLElement =>
  ctx.doc.importNode(element, true);

function remove(ctx: Context, element: HTMLElement): void {
  ctx.hooks.beforeRemove(element);
  element.remove();
}

/**
 * Puts `desired` in that order at the front of `container`'s matching
 * children (keyed nodes, or behavior wrappers), moving only out-of-order
 * elements; new elements land before `anchor`.
 */
function order(
  container: HTMLElement,
  current: HTMLElement[],
  desired: readonly HTMLElement[],
  anchor: () => Node | null,
): void {
  const list = [...current];
  desired.forEach((element, index) => {
    if (list[index] === element) return;
    const at = list.indexOf(element);
    if (at >= 0) list.splice(at, 1);
    container.insertBefore(element, list[index] ?? anchor());
    list.splice(index, 0, element);
  });
}

/**
 * Non-keyed layers of a holder on one side of its `.crystal-children` (paint
 * layers, `.crystal-text` before it; the inner-shadow layer after it),
 * replaced position by position where `previous` and `next` differ.
 */
function syncLayers(
  ctx: Context,
  key: string,
  live: HTMLElement[],
  previous: HTMLElement[],
  next: HTMLElement[],
  insert: (element: HTMLElement, at: HTMLElement | undefined) => void,
  touch: () => void,
): void {
  const count = Math.max(previous.length, next.length);
  for (let index = 0; index < count; index++) {
    const before = previous[index];
    const after = next[index];
    const current = live[index];
    if (before && after && before.isEqualNode(after) && current) continue;
    if (!after && !(current && before)) continue;
    const isText =
      after?.classList.contains('crystal-text') ||
      before?.classList.contains('crystal-text') === true;
    if (isText) touch();
    if (after?.classList.contains('crystal-text')) ctx.textChanged.push(key);
    if (!after) {
      remove(ctx, current!);
      continue;
    }
    const replacement = fresh(ctx, after);
    if (current && before) {
      ctx.hooks.beforeRemove(current);
      current.replaceWith(replacement);
    } else insert(replacement, live[index]);
  }
}

function split(holder: HTMLElement, children: HTMLElement) {
  const all = elementChildren(holder);
  const at = all.indexOf(children);
  return { before: all.slice(0, at), after: all.slice(at + 1) };
}

/** Brings one kept node's own markup from `previous` to `next`. */
function syncNode(
  ctx: Context,
  key: string,
  live: HTMLElement,
  previous: HTMLElement | null,
  next: HTMLElement,
): void {
  const syncOuterStyle = ctx.hooks.syncOuterStyle;
  const liveParts = partsOf(live);
  const nextParts = partsOf(next)!;
  const previousParts = previous ? partsOf(previous) : null;
  if (
    !previous ||
    !previousParts ||
    !liveParts ||
    (previousParts.variant === null) !== (nextParts.variant === null) ||
    (liveParts.variant === null) !== (nextParts.variant === null)
  ) {
    // No trustworthy baseline, or the node changed shape: rebuild it whole.
    const replacement = fresh(ctx, next);
    ctx.hooks.beforeRemove(live);
    live.replaceWith(replacement);
    ctx.changed.push(key);
    ctx.rebuilt.push(key);
    for (const nested of replacement.querySelectorAll(`[${KEY}]`))
      ctx.added.push(nested.getAttribute(KEY)!);
    return;
  }
  if (
    !ownMarkup(previous, syncOuterStyle).isEqualNode(
      ownMarkup(next, syncOuterStyle),
    )
  ) {
    ctx.changed.push(key);
    syncAttributes(
      live,
      previous,
      next,
      new Set(syncOuterStyle ? [] : ['style']),
    );
    const none = new Set<string>();
    syncAttributes(liveParts.body, previousParts.body, nextParts.body, none);
    if (liveParts.variant && previousParts.variant && nextParts.variant)
      syncAttributes(
        liveParts.variant,
        previousParts.variant,
        nextParts.variant,
        none,
      );
    syncAttributes(
      liveParts.children,
      previousParts.children,
      nextParts.children,
      none,
    );
    let touched = false;
    const touch = (): void => {
      if (touched) return;
      touched = true;
      ctx.partsReplaced.push(key);
      ctx.hooks.beforePartsChange?.(liveParts.body);
    };
    const liveLayers = split(liveParts.holder, liveParts.children);
    const previousLayers = split(previousParts.holder, previousParts.children);
    const nextLayers = split(nextParts.holder, nextParts.children);
    syncLayers(
      ctx,
      key,
      liveLayers.before,
      previousLayers.before,
      nextLayers.before,
      (element) => liveParts.holder.insertBefore(element, liveParts.children),
      touch,
    );
    syncLayers(
      ctx,
      key,
      liveLayers.after,
      previousLayers.after,
      nextLayers.after,
      (element, at) =>
        liveParts.holder.insertBefore(element, at?.nextSibling ?? null),
      touch,
    );
    syncWrappers(
      ctx,
      liveParts.children,
      previousParts.children,
      nextParts.children,
      touch,
    );
  }
  reconcile(
    ctx,
    liveParts.children,
    previousParts.children,
    nextParts.children,
  );
}

/** Behavior wrappers by entry id: kept live unless their markup changed. */
function syncWrappers(
  ctx: Context,
  live: HTMLElement,
  previous: HTMLElement,
  next: HTMLElement,
  touch: () => void,
): void {
  const idOf = (element: Element) => element.getAttribute(WRAPPER)!;
  const liveById = new Map(wrappers(live).map((w) => [idOf(w), w]));
  const previousById = new Map(wrappers(previous).map((w) => [idOf(w), w]));
  const desired: HTMLElement[] = [];
  const nextIds = new Set<string>();
  for (const wrapper of wrappers(next)) {
    const id = idOf(wrapper);
    nextIds.add(id);
    const current = liveById.get(id);
    const before = previousById.get(id);
    if (current && before?.isEqualNode(wrapper)) {
      desired.push(current);
      continue;
    }
    touch();
    const replacement = fresh(ctx, wrapper);
    if (current) {
      ctx.hooks.beforeRemove(current);
      current.replaceWith(replacement);
    }
    desired.push(replacement);
  }
  for (const [id, wrapper] of liveById)
    if (!nextIds.has(id)) {
      touch();
      remove(ctx, wrapper);
    }
  order(live, wrappers(live), desired, () => null);
}

/** Keyed children of one container: keep, move, insert, remove, then recurse. */
function reconcile(
  ctx: Context,
  live: HTMLElement,
  previous: HTMLElement | null,
  next: HTMLElement,
): void {
  const liveByKey = new Map<string, HTMLElement>();
  for (const child of keyedChildren(live)) liveByKey.set(keyOf(child)!, child);
  const previousByKey = new Map<string, HTMLElement>();
  if (previous)
    for (const child of keyedChildren(previous))
      previousByKey.set(keyOf(child)!, child);
  const target = keyedChildren(next);
  const nextKeys = new Set(target.map((child) => keyOf(child)!));
  for (const [key, element] of liveByKey)
    if (!nextKeys.has(key)) {
      remove(ctx, element);
      liveByKey.delete(key);
      ctx.removed.push(key);
    }
  const desired = target.map((child) => {
    const key = keyOf(child)!;
    const kept = liveByKey.get(key);
    if (kept) return kept;
    ctx.added.push(key);
    return fresh(ctx, child);
  });
  // New keyed nodes go before the first behavior wrapper (wrappers trail them).
  order(live, keyedChildren(live), desired, () => wrappers(live)[0] ?? null);
  target.forEach((child, index) => {
    const key = keyOf(child)!;
    if (!liveByKey.has(key)) return;
    syncNode(ctx, key, desired[index]!, previousByKey.get(key) ?? null, child);
  });
}

/**
 * Morphs `live` (the document's `<main>`) from `previous` to `next` (both
 * detached `<main>` elements). Throws — before writing anything — when `next`
 * repeats a key or a keyed element sits outside the exported structure.
 */
export function morphByKey(
  live: HTMLElement,
  previous: HTMLElement,
  next: HTMLElement,
  hooks: MorphHooks,
): MorphResult {
  validateMorphTarget(next);
  const ctx: Context = {
    doc: live.ownerDocument,
    hooks,
    added: [],
    removed: [],
    changed: [],
    textChanged: [],
    rebuilt: [],
    partsReplaced: [],
  };
  reconcile(ctx, live, previous, next);
  return {
    added: ctx.added,
    removed: ctx.removed,
    changed: ctx.changed,
    textChanged: [...new Set(ctx.textChanged)],
    rebuilt: ctx.rebuilt,
    partsReplaced: ctx.partsReplaced,
  };
}
