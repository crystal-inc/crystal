import { normalizeCanvasModifiers } from '@repo/shared';
import {
  TWIN_MESSAGE_LIMITS,
  type TwinToHostMessage,
} from '../twin/bridgeMessages';

type KeyFields = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>;

/** Editor zoom shortcuts held with Cmd / Ctrl. */
const ZOOM_CODES = new Set([
  'Equal',
  'Minus',
  'NumpadAdd',
  'NumpadSubtract',
  'Digit0',
]);
/** Editor zoom-to shortcuts held with Shift alone. */
const SHIFT_ZOOM_CODES = new Set(['Digit0', 'Digit1', 'Digit2']);

function isModifiedZoom(event: KeyFields): boolean {
  return (event.metaKey || event.ctrlKey) && ZOOM_CODES.has(event.code);
}

/**
 * Alt+F, the editor's Focus toggle: pressed in the twin, it leaves Focus.
 * Option turns the key into a symbol on macOS (`ƒ`), so a key that is not a
 * plain letter or digit is matched by its code, as the editor matches it.
 */
function isFocusToggle(event: KeyFields): boolean {
  if (!event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) {
    return false;
  }
  const key = event.key.toLowerCase();
  return key === 'f' || (!/^[a-z0-9]$/.test(key) && event.code === 'KeyF');
}

/**
 * Keys the twin hands to the editor: Escape and Alt+F (leave Focus) and the
 * editor's zoom shortcuts. Everything else stays with the page.
 */
export function isForwardedKey(event: KeyFields): boolean {
  if (event.key === 'Escape') return true;
  if (isFocusToggle(event)) return true;
  if (isModifiedZoom(event)) return true;
  return (
    event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    SHIFT_ZOOM_CODES.has(event.code)
  );
}

function scrollableOverflow(value: string): boolean {
  return value === 'auto' || value === 'scroll';
}

/**
 * Whether anything on the event path can still scroll in the direction of
 * each delta. An element counts when its overflow on that axis is `auto` or
 * `scroll` (the document's scrolling element unless it is `hidden`) and it is
 * not already at the end the delta pushes toward.
 */
export function scrollCapacity(
  path: readonly Element[],
  deltaX: number,
  deltaY: number,
  style: (el: Element) => Pick<CSSStyleDeclaration, 'overflowX' | 'overflowY'>,
): { canScrollX: boolean; canScrollY: boolean } {
  let canScrollX = false,
    canScrollY = false;
  for (const el of path) {
    if (canScrollX && canScrollY) break;
    const root = el.ownerDocument?.scrollingElement === el;
    const { overflowX, overflowY } = style(el);
    const allows = (overflow: string): boolean =>
      root ? overflow !== 'hidden' : scrollableOverflow(overflow);
    if (!canScrollX && deltaX !== 0 && allows(overflowX))
      canScrollX =
        deltaX < 0
          ? el.scrollLeft > 0
          : el.scrollLeft + el.clientWidth < el.scrollWidth;
    if (!canScrollY && deltaY !== 0 && allows(overflowY))
      canScrollY =
        deltaY < 0
          ? el.scrollTop > 0
          : el.scrollTop + el.clientHeight < el.scrollHeight;
  }
  return { canScrollX, canScrollY };
}

/** Finite and within the bridge's magnitude cap, so the host's parser admits it. */
function bounded(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const limit = TWIN_MESSAGE_LIMITS.delta;
  return Math.max(-limit, Math.min(limit, value));
}

function deltaModeOf(value: number): 0 | 1 | 2 {
  return value === 1 ? 1 : value === 2 ? 2 : 0;
}

/** Form fields that take typing; an `<input>` only for its text-entry types. */
const FIELD_SELECTOR = 'input,textarea,select';

/**
 * `<input>` types a keystroke edits. A checkbox, radio, range, colour, file or
 * button-like input keeps focus after a click but takes no typing, so the
 * editor keys (Escape among them) still belong to the host there. `type`
 * reads back lowercased, and an unknown type as `text`.
 */
const TEXT_ENTRY_INPUT_TYPES: ReadonlySet<string> = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
]);

const EDITABLE_CONTENT_SELECTOR =
  '[contenteditable]:not([contenteditable="false"])';

/** Where a key event landed: the innermost node on its path. */
function keyTarget(event: Event): Partial<HTMLElement> | null {
  return (event.composedPath()[0] ?? event.target) as Partial<HTMLElement> | null;
}

function isEditableTarget(event: Event): boolean {
  const target = keyTarget(event);
  if (typeof target?.closest !== 'function') return false;
  const field = target.closest(FIELD_SELECTOR) as HTMLInputElement | null;
  if (field !== null)
    return (
      field.tagName !== 'INPUT' || TEXT_ENTRY_INPUT_TYPES.has(field.type)
    );
  return (
    target.isContentEditable === true ||
    target.closest(EDITABLE_CONTENT_SELECTOR) !== null
  );
}

/**
 * Controls a Space press activates or toggles: any `<input>` that is not a
 * text field (those are editable already), buttons, a `<details>` summary and
 * their ARIA equivalents. Space pressed on one belongs to the page.
 */
const SPACE_CONTROL_SELECTOR =
  'button,summary,input,[role="button"],[role="checkbox"],[role="switch"],[role="radio"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="tab"]';

/**
 * Whether this Space press is the canvas's pan modifier rather than the
 * page's: not typed into a field, not on a control Space activates, not
 * mid-composition and not part of a Cmd / Ctrl chord.
 */
export function isPanHoldKey(event: KeyboardEvent): boolean {
  if (event.key !== ' ' && event.code !== 'Space') return false;
  if (event.metaKey || event.ctrlKey || event.isComposing) return false;
  if (isEditableTarget(event)) return false;
  const target = keyTarget(event);
  return (
    typeof target?.closest !== 'function' ||
    target.closest(SPACE_CONTROL_SELECTOR) === null
  );
}

/** Every event of a middle-button press, kept from the page while it pans. */
const MIDDLE_PRESS_EVENTS = ['mousedown', 'mouseup', 'auxclick'] as const;

/**
 * Every pointer, mouse and click event of one primary-modifier click. All of
 * them are kept from the page, so neither behavior code nor a link sees any
 * part of a click that selects; only the `pointerdown` posts the selection.
 */
const SELECT_CLICK_EVENTS = [
  'pointerdown',
  'mousedown',
  'pointerup',
  'mouseup',
  'click',
  'auxclick',
  'dblclick',
] as const;

const OCCURRENCE_SELECTOR = '.crystal-node[data-crystal-key]';

/**
 * The selection a primary-modifier press asks for: the nearest occurrence
 * under the pointer — the deepest layer, as the canvas's deep select picks —
 * or null when there is none or its ids would not cross the bridge.
 */
function selectMessage(event: Event): TwinToHostMessage | null {
  const target = (event.composedPath()[0] ??
    event.target) as Partial<Element> | null;
  if (typeof target?.closest !== 'function') return null;
  const occurrence = target.closest(OCCURRENCE_SELECTOR);
  const key = occurrence?.getAttribute('data-crystal-key') ?? '';
  const nodeId = occurrence?.getAttribute('data-crystal-id') ?? '';
  if (
    key.length === 0 ||
    key.length > TWIN_MESSAGE_LIMITS.occurrence ||
    nodeId.length === 0 ||
    nodeId.length > TWIN_MESSAGE_LIMITS.id
  )
    return null;
  return { type: 'crystal:select', key, nodeId };
}

/** WebKit's pinch events; not in the DOM typings. */
interface GestureLike extends Event {
  readonly scale: number;
  readonly clientX?: number;
  readonly clientY?: number;
}

/**
 * Forwards the editor's shortcuts, every wheel and the canvas's deep select to
 * the host. A click with the primary modifier (Cmd on Apple platforms, Ctrl
 * elsewhere, read exactly as the canvas reads it) never reaches the page: the
 * press posts `crystal:select` for the occurrence under it. The twin keeps
 * a wheel it can scroll; one it cannot (or a Ctrl/Cmd zoom wheel, or a WebKit
 * pinch) is prevented so the browser neither zooms nor rubber-bands the page,
 * and the host pans or zooms the canvas instead. Space held outside fields and
 * controls posts `crystal:pan-hold` (the host then lets presses through to the
 * canvas), and a middle-button drag never reaches the page: it posts
 * `crystal:pan` steps the host pans the canvas by. Returns the uninstaller.
 */
export function installInputForwarding(
  win: Window,
  post: (message: TwinToHostMessage) => void,
): () => void {
  const doc = win.document;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!isForwardedKey(event)) return;
    if (event.key.length > TWIN_MESSAGE_LIMITS.key) return;
    // Typing belongs to the page: Escape and Shift+digit inside a field (or
    // mid-composition) stay there. Cmd/Ctrl zoom has no meaning in a field.
    if (
      !isModifiedZoom(event) &&
      (event.isComposing || isEditableTarget(event))
    )
      return;
    post({
      type: 'crystal:input',
      input: {
        kind: 'key',
        key: event.key,
        code: event.code.slice(0, TWIN_MESSAGE_LIMITS.key),
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
      },
    });
    if (isModifiedZoom(event)) event.preventDefault();
  };
  const onWheel = (event: WheelEvent): void => {
    const path = event
      .composedPath()
      .filter(
        (target): target is Element => (target as Partial<Node>).nodeType === 1,
      );
    const scroller = doc.scrollingElement;
    if (scroller && !path.includes(scroller)) path.push(scroller);
    const { canScrollX, canScrollY } = scrollCapacity(
      path,
      event.deltaX,
      event.deltaY,
      (el) => win.getComputedStyle(el),
    );
    // Only the dominant axis is posted, so the host never pans sideways
    // while the page scrolls vertically (or the reverse).
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    post({
      type: 'crystal:input',
      input: {
        kind: 'wheel',
        deltaX: horizontal ? bounded(event.deltaX) : 0,
        deltaY: horizontal ? 0 : bounded(event.deltaY),
        deltaMode: deltaModeOf(event.deltaMode),
        clientX: bounded(event.clientX),
        clientY: bounded(event.clientY),
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        canScrollX,
        canScrollY,
      },
    });
    const canTake = horizontal ? canScrollX : canScrollY;
    if (event.ctrlKey || event.metaKey || !canTake) event.preventDefault();
  };
  let previousScale = 1;
  const onGestureStart = (event: Event): void => {
    event.preventDefault();
    previousScale = 1;
  };
  const onGestureChange = (event: Event): void => {
    event.preventDefault();
    const gesture = event as GestureLike;
    const scale = gesture.scale;
    if (!Number.isFinite(scale) || scale <= 0) return;
    const deltaY = (previousScale / scale - 1) * 100;
    previousScale = scale;
    post({
      type: 'crystal:input',
      input: {
        kind: 'wheel',
        deltaX: 0,
        deltaY: bounded(deltaY),
        deltaMode: 0,
        clientX: bounded(gesture.clientX ?? 0),
        clientY: bounded(gesture.clientY ?? 0),
        ctrlKey: true,
        metaKey: false,
        canScrollX: false,
        canScrollY: false,
      },
    });
  };
  // Space held: the canvas's pan modifier. The host lets presses through to
  // the canvas while it is held; the page keeps Space typed into a field or
  // pressed on a control.
  let panHeld = false;
  const setPanHeld = (held: boolean): void => {
    if (panHeld === held) return;
    panHeld = held;
    post({ type: 'crystal:pan-hold', held });
  };
  const onSpaceDown = (event: KeyboardEvent): void => {
    if (event.key !== ' ' && event.code !== 'Space') return;
    if (!panHeld && (event.repeat || !isPanHoldKey(event))) return;
    // Neither the press nor its repeats scroll the page.
    event.preventDefault();
    setPanHeld(true);
  };
  const onSpaceUp = (event: KeyboardEvent): void => {
    if (event.key === ' ' || event.code === 'Space') setPanHeld(false);
  };
  const releasePan = (): void => setPanHeld(false);
  const onVisibility = (): void => {
    if (doc.visibilityState === 'hidden') releasePan();
  };
  // A middle-button drag pans the canvas, as it does on the canvas itself;
  // measured in screen px, so the twin following the camera under a still
  // pointer is no movement.
  let drag: {
    pointerId: number;
    screenX: number;
    screenY: number;
    cursor: string;
  } | null = null;
  const root = doc.documentElement;
  const endDrag = (): void => {
    if (!drag) return;
    root.style.cursor = drag.cursor;
    drag = null;
  };
  const onMiddleDown = (event: PointerEvent): void => {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    endDrag();
    drag = {
      pointerId: event.pointerId,
      screenX: event.screenX,
      screenY: event.screenY,
      cursor: root.style.cursor,
    };
    root.style.cursor = 'grabbing';
    const target = event.target as Partial<Element> | null;
    try {
      target?.setPointerCapture?.(event.pointerId);
    } catch {
      // A target that cannot capture still delivers moves while in the twin.
    }
  };
  const onMiddleMove = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopImmediatePropagation();
    const dx = event.screenX - drag.screenX;
    const dy = event.screenY - drag.screenY;
    drag.screenX = event.screenX;
    drag.screenY = event.screenY;
    if (dx !== 0 || dy !== 0)
      post({ type: 'crystal:pan', dx: bounded(dx), dy: bounded(dy) });
  };
  const onMiddleUp = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    endDrag();
  };
  const onMiddleMouse = (event: MouseEvent): void => {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onSelectClick = (event: Event): void => {
    const pointer = event as MouseEvent;
    const userAgent = win.navigator?.userAgent ?? '';
    if (!normalizeCanvasModifiers(pointer, userAgent).primary) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'pointerdown' || pointer.button !== 0) return;
    const message = selectMessage(event);
    if (message) post(message);
  };
  const capture = { capture: true } as const;
  const active = { capture: true, passive: false } as const;
  // Before the select click: a middle press pans whatever modifier is held.
  win.addEventListener('pointerdown', onMiddleDown, active);
  win.addEventListener('pointermove', onMiddleMove, capture);
  win.addEventListener('pointerup', onMiddleUp, active);
  win.addEventListener('pointercancel', onMiddleUp, active);
  for (const type of MIDDLE_PRESS_EVENTS)
    win.addEventListener(type, onMiddleMouse, active);
  for (const type of SELECT_CLICK_EVENTS)
    win.addEventListener(type, onSelectClick, active);
  win.addEventListener('keydown', onKeyDown, capture);
  win.addEventListener('keydown', onSpaceDown, active);
  win.addEventListener('keyup', onSpaceUp, capture);
  win.addEventListener('blur', releasePan);
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('wheel', onWheel, active);
  win.addEventListener('gesturestart', onGestureStart, active);
  win.addEventListener('gesturechange', onGestureChange, active);
  return () => {
    releasePan();
    endDrag();
    win.removeEventListener('pointerdown', onMiddleDown, active);
    win.removeEventListener('pointermove', onMiddleMove, capture);
    win.removeEventListener('pointerup', onMiddleUp, active);
    win.removeEventListener('pointercancel', onMiddleUp, active);
    for (const type of MIDDLE_PRESS_EVENTS)
      win.removeEventListener(type, onMiddleMouse, active);
    for (const type of SELECT_CLICK_EVENTS)
      win.removeEventListener(type, onSelectClick, active);
    win.removeEventListener('keydown', onKeyDown, capture);
    win.removeEventListener('keydown', onSpaceDown, active);
    win.removeEventListener('keyup', onSpaceUp, capture);
    win.removeEventListener('blur', releasePan);
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('wheel', onWheel, active);
    win.removeEventListener('gesturestart', onGestureStart, active);
    win.removeEventListener('gesturechange', onGestureChange, active);
  };
}
