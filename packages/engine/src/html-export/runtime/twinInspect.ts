import { normalizeCanvasModifiers } from '@repo/shared';
import {
  parseHostToTwinMessage,
  TWIN_MESSAGE_LIMITS,
  type TwinOccurrenceQuad,
  type TwinToHostMessage,
} from '../twin/bridgeMessages';

const OCCURRENCE_SELECTOR = '.crystal-node[data-crystal-key]';

/** The style that keeps the arrow cursor over the whole page while inspecting. */
const INSPECT_CURSOR_ATTRIBUTE = 'data-crystal-inspect';
const INSPECT_CURSOR_CSS = '*,*::before,*::after{cursor:default!important}';

/** The 2×2 linear part of a CSS transform: `[a, b, c, d]` of `matrix(a,b,c,d,e,f)`. */
type Linear = readonly [number, number, number, number];

const IDENTITY: Linear = [1, 0, 0, 1];

/**
 * The linear part of a computed `transform`. Browsers compute it as `none`,
 * `matrix(…)` or `matrix3d(…)` (whose 2D part is entries 0, 1, 4, 5); anything
 * else — only an uncomputing test DOM produces it — counts as no transform.
 */
export function linearPart(transform: string): Linear {
  const match = /^matrix(3d)?\(([^)]*)\)$/.exec(transform.trim());
  if (!match) return IDENTITY;
  const values = match[2]!.split(',').map(Number);
  const picked =
    match[1] === '3d'
      ? values.length === 16
        ? [values[0]!, values[1]!, values[4]!, values[5]!]
        : null
      : values.length === 6
        ? values.slice(0, 4)
        : null;
  if (!picked || !picked.every(Number.isFinite)) return IDENTITY;
  return picked as unknown as Linear;
}

/** `outer · inner`, both column-major `[a, b, c, d]` (x' = a·x + c·y). */
function compose(outer: Linear, inner: Linear): Linear {
  const [a, b, c, d] = outer;
  const [e, f, g, h] = inner;
  return [a * e + c * f, b * e + d * f, a * g + c * h, b * g + d * h];
}

/**
 * The four corners of `element`'s border box in the twin's viewport px,
 * every transform on it and its ancestors included.
 *
 * `getBoundingClientRect` gives only the axis-aligned bounds of the drawn box,
 * and `getBoxQuads` exists in Firefox alone. But a chain of 2D CSS transforms
 * is one affine map, and its LINEAR part is just the product of each
 * element's own linear part — transform origins, offsets and scrolling move
 * the box without turning it. So the box is the untransformed `w × h`
 * rectangle carried by that product, and the one remaining unknown, its
 * translation, is fixed by where the bounding rect puts the result. Exact in
 * every engine for 2D transforms; a 3D transform contributes its 2D part, and
 * the individual `rotate` / `scale` properties (unused by the export) are not
 * read. Null for an element that draws nothing.
 */
export function occurrenceQuad(
  element: Element,
  style: (el: Element) => Pick<CSSStyleDeclaration, 'transform'>,
): TwinOccurrenceQuad['quad'] | null {
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  const html = element as Partial<HTMLElement>;
  const width =
    typeof html.offsetWidth === 'number' && html.offsetWidth > 0
      ? html.offsetWidth
      : rect.width;
  const height =
    typeof html.offsetHeight === 'number' && html.offsetHeight > 0
      ? html.offsetHeight
      : rect.height;
  let linear = IDENTITY;
  for (let el: Element | null = element; el; el = el.parentElement)
    linear = compose(linearPart(style(el).transform ?? ''), linear);
  const [a, b, c, d] = linear;
  const local = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ] as const;
  const mapped = local.map(([x, y]) => [a * x + c * y, b * x + d * y] as const);
  const tx = rect.left - Math.min(...mapped.map(([x]) => x));
  const ty = rect.top - Math.min(...mapped.map(([, y]) => y));
  const quad = mapped.flatMap(([x, y]) => [x + tx, y + ty]);
  const limit = TWIN_MESSAGE_LIMITS.delta;
  if (!quad.every((v) => Number.isFinite(v) && Math.abs(v) <= limit))
    return null;
  return quad as TwinOccurrenceQuad['quad'];
}

/**
 * What an occurrence PAINTS: its `.crystal-body`, which fills the node's box
 * but carries behavior CSS — a hover lift, a press scale — as its own
 * transform. Measuring the outer `.crystal-node` would outline where the
 * element sits unlifted, a lift away from what the user sees. A node without
 * a body (none is emitted that way today) is measured itself.
 */
function paintedBox(occurrence: Element): Element {
  for (const child of occurrence.children)
    if (child.classList.contains('crystal-body')) return child;
  return occurrence;
}

function occurrenceOf(
  element: Element,
  style: (el: Element) => Pick<CSSStyleDeclaration, 'transform'>,
): TwinOccurrenceQuad | null {
  if (element.closest('[data-crystal-variant-id][hidden]')) return null;
  const key = element.getAttribute('data-crystal-key') ?? '';
  const nodeId = element.getAttribute('data-crystal-id') ?? '';
  if (
    key.length === 0 ||
    key.length > TWIN_MESSAGE_LIMITS.occurrence ||
    nodeId.length === 0 ||
    nodeId.length > TWIN_MESSAGE_LIMITS.id
  )
    return null;
  const quad = occurrenceQuad(paintedBox(element), style);
  return quad ? { key, nodeId, quad } : null;
}

/** A CSS string literal holding `value`. */
function cssString(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\a ')}"`;
}

export interface TwinInspectOptions {
  /** One frame callback; default `requestAnimationFrame`. Returns the canceller. */
  readonly schedule?: (frame: () => void) => () => void;
}

/**
 * The twin's half of inspect mode, the canvas look the editor draws over the
 * twin while the select modifier is held.
 *
 * Always: posts `crystal:modifier` whenever the twin's view of that modifier
 * changes — a key pressed or released with focus in the twin, a pointer move
 * carrying it, the twin losing focus or being hidden (released). While the
 * host says `crystal:inspect { on: true }`: shows the arrow cursor and, once
 * per animation frame, measures the occurrence under the pointer and every
 * occurrence of the host's keys, posting `crystal:inspect-geometry` only when
 * that changed — so scrolling, a resize, a patch or a running animation are
 * followed without listening for each. Off, it measures nothing and the page
 * is untouched. Returns the uninstaller.
 */
export function installTwinInspect(
  win: Window,
  post: (message: TwinToHostMessage) => void,
  options: TwinInspectOptions = {},
): () => void {
  const doc = win.document;
  const schedule =
    options.schedule ??
    ((frame: () => void) => {
      const id = win.requestAnimationFrame(frame);
      return () => win.cancelAnimationFrame(id);
    });
  const style = (el: Element) => win.getComputedStyle(el);
  const userAgent = (): string => win.navigator?.userAgent ?? '';

  let primary = false;
  const report = (next: boolean): void => {
    if (next === primary) return;
    primary = next;
    post({ type: 'crystal:modifier', primary: next });
  };

  let on = false;
  let keys: readonly string[] = [];
  /** Last pointer position in viewport px, null once it left the page. */
  let pointer: { x: number; y: number; target: Element | null } | null = null;
  let lastPosted = '';
  let cancelFrame: (() => void) | null = null;
  let cursorStyle: HTMLStyleElement | null = null;

  const underPointer = (): Element | null => {
    if (!pointer) return null;
    const at = (doc as Partial<Document>).elementFromPoint;
    const element =
      typeof at === 'function' ? at.call(doc, pointer.x, pointer.y) : null;
    return element ?? pointer.target;
  };

  const measure = (): void => {
    const hit = underPointer()?.closest(OCCURRENCE_SELECTOR) ?? null;
    const hover = hit ? occurrenceOf(hit, style) : null;
    const selection: TwinOccurrenceQuad[] = [];
    for (const key of keys) {
      for (const element of doc.querySelectorAll(
        `.crystal-node[data-crystal-key=${cssString(key)}]`,
      )) {
        if (selection.length >= TWIN_MESSAGE_LIMITS.inspect) break;
        const occurrence = occurrenceOf(element, style);
        if (occurrence) selection.push(occurrence);
      }
    }
    const message: TwinToHostMessage = {
      type: 'crystal:inspect-geometry',
      hover,
      selection,
    };
    const serialized = JSON.stringify(message);
    if (serialized === lastPosted) return;
    lastPosted = serialized;
    post(message);
  };

  const frame = (): void => {
    cancelFrame = null;
    if (!on) return;
    measure();
    cancelFrame = schedule(frame);
  };

  const setInspect = (nextOn: boolean, nextKeys: readonly string[]): void => {
    keys = nextKeys;
    if (nextOn === on) return;
    on = nextOn;
    if (on) {
      lastPosted = '';
      cursorStyle = doc.createElement('style');
      cursorStyle.setAttribute(INSPECT_CURSOR_ATTRIBUTE, '');
      cursorStyle.textContent = INSPECT_CURSOR_CSS;
      (doc.head ?? doc.documentElement).append(cursorStyle);
      cancelFrame = schedule(frame);
    } else {
      cancelFrame?.();
      cancelFrame = null;
      cursorStyle?.remove();
      cursorStyle = null;
    }
  };

  const onKey = (event: KeyboardEvent): void =>
    report(normalizeCanvasModifiers(event, userAgent()).primary);
  const onPointerMove = (event: PointerEvent): void => {
    const target = (event.composedPath()[0] ?? event.target) as Element | null;
    pointer = {
      x: event.clientX,
      y: event.clientY,
      target: typeof target?.closest === 'function' ? target : null,
    };
    report(normalizeCanvasModifiers(event, userAgent()).primary);
  };
  const onPointerOut = (event: PointerEvent): void => {
    if (event.relatedTarget === null) pointer = null;
  };
  const onBlur = (): void => report(false);
  const onVisibility = (): void => {
    if (doc.visibilityState === 'hidden') report(false);
  };
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== win.parent) return;
    const message = parseHostToTwinMessage(event.data);
    if (message?.type === 'crystal:inspect')
      setInspect(message.on, message.keys);
  };

  const capture = { capture: true } as const;
  win.addEventListener('keydown', onKey, capture);
  win.addEventListener('keyup', onKey, capture);
  win.addEventListener('pointermove', onPointerMove, capture);
  win.addEventListener('pointerout', onPointerOut, capture);
  win.addEventListener('blur', onBlur);
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('message', onMessage);
  return () => {
    setInspect(false, []);
    win.removeEventListener('keydown', onKey, capture);
    win.removeEventListener('keyup', onKey, capture);
    win.removeEventListener('pointermove', onPointerMove, capture);
    win.removeEventListener('pointerout', onPointerOut, capture);
    win.removeEventListener('blur', onBlur);
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('message', onMessage);
  };
}
