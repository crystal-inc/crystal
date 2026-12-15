import { browser } from '@wdio/globals';

import type { InputAdapterKey } from '../runtime/adapters.ts';
import { inputAdapterKey } from '../runtime/adapters.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import type { E2ETarget } from '../runtime/target.ts';
import { domElementBounds } from '../accessibility/element.ts';
import { createKeyboard, type Keyboard } from './keyboard.ts';
import {
  canFocusControlWithKeyboard,
  focusControlWithKeyboard,
} from './controlKeyboardFocus.ts';
import { clickGesture, rightClickGesture } from './gesture.ts';
import {
  viewportPoint,
  type HeldKey,
  type InputProgram,
  type ViewportPoint,
} from './program.ts';
import { clickMac2ControlById } from './transport/mac2.ts';
import type { InputBinding } from './binding.ts';
import type { InputProgramExecutor } from './composer.ts';
import {
  encodeW3cInputProgram,
  type W3cPointerInputSource,
} from './encoding/w3c.ts';
import { pointInBounds } from './geometry.ts';
import { observedValue, waitUntilValue } from '../wait.ts';
import { requireNativeRuntimeCommand } from '../../../services/nativeRuntime/runtimeCommands.ts';

interface PreparedControlActivation {
  activate(): Promise<void>;
}

export interface ControlActivationOptions {
  readonly scrollContainer?: ControlElement;
  /**
   * Which button the pointer presses. `'secondary'` is a right-click: the
   * gesture that asks a control for its context menu.
   *
   * A secondary press is ALWAYS aimed at a point, on every adapter: no
   * accessibility bridge offers "open this control's menu" by name, so there is
   * no named route to fall back on. Saying so here rather than at each call
   * site is what keeps the reachability guarantee below (scroll it into view,
   * then settle on the point BEING the control's own) attached to a
   * right-click as firmly as it is to a click.
   */
  readonly button?: 'primary' | 'secondary';
  /** Keys held through the click (e.g. Shift to add to a selection). A held
   *  key needs a real pointer press, so it always aims. */
  readonly whileHolding?: readonly HeldKey[];
  /**
   * Why this control cannot be reached by NAME, when it cannot.
   *
   * On Mac2 a control is normally activated through the accessibility bridge by
   * naming it, which asks nothing of its reported geometry; see the handler
   * table below for why that matters. Four kinds of control are not reachable
   * that way, and each says which it is:
   *
   * - `'takes-focus'`: typing follows the click. Naming activates a web input
   *   without moving focus into it, so the keystrokes would go nowhere.
   * - `'menu-item'`, the bridge does not activate a menu item by name at all:
   *   measured, the menu stayed open and the item never fired.
   * - `'opens-menu'`: a web button must dispatch a real pointer click so its
   *   portalled menu is reliably mounted before the option lookup begins.
   * - `'requires-pointer-event'`: the native accessibility action is accepted
   *   but the WebKit control does not receive the pointer event it handles.
   *
   * These controls need a verified pointer aim. A covered text input can
   * instead take focus through native keyboard navigation: Tab on the web,
   * Option-Tab on embedded macOS. Subsequent typing still waits for that exact
   * input to own focus.
   */
  readonly mustBeAimed?:
    'takes-focus' | 'menu-item' | 'opens-menu' | 'requires-pointer-event';
}

export interface ControlElement {
  readonly elementId: string;
}

interface ControlActivation {
  prepare(
    element: ControlElement,
    options?: ControlActivationOptions,
  ): Promise<PreparedControlActivation>;
}

interface ActivationRequest {
  readonly elementId: string;
  /** Absent when the control is named rather than aimed at; see the handlers. */
  readonly program: InputProgram | undefined;
  readonly aimed: boolean;
}

type ActivationHandler = (request: ActivationRequest) => Promise<void>;
type ElementBounds = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;
type BoundsResolver = (
  element: ControlElement,
  driver: WebdriverIO.Browser,
) => Promise<ElementBounds>;
type ActivationHandlerFactory = (options: {
  readonly driver: WebdriverIO.Browser;
  readonly executeProgram: InputProgramExecutor;
  readonly touchBinding?: InputBinding;
}) => ActivationHandler;

function requireProgram(program: InputProgram | undefined): InputProgram {
  if (program === undefined) {
    throw new Error('This control activation aims at a point and has none');
  }
  return program;
}

function requirePointerSource(program: InputProgram): W3cPointerInputSource {
  const sources = encodeW3cInputProgram(program);
  const [source] = sources;
  if (sources.length !== 1 || source?.type !== 'pointer') {
    throw new Error('Control activation requires one pointer source');
  }
  return source;
}

const ACTIVATION_HANDLERS = Object.freeze({
  'web-bidi':
    ({ executeProgram }) =>
    async ({ program }) => {
      await executeProgram(requireProgram(program));
    },
  // A CONTROL IS NAMED; A POINT IS AIMED AT, and on Mac2 the choice is forced.
  //
  // The native accessibility bridge reports geometry for a web control that is
  // not always the control's own: measured, a 32pt square button reported 174pt
  // wide, inflated leftward across the menu triggers preceding it, right edge
  // correct and left edge not, while the buttons that ARE menus reported their
  // true width. A point derived from such a rect lands on a neighbouring control:
  // silently, and only on this profile.
  //
  // So an activation-only control is NAMED: XCTest sends a real click to the
  // real control, and it is the only party that knows where the control is. A
  // control that must end up holding keyboard focus is AIMED AT, because naming
  // one activates it without moving focus into a web input, and those controls
  // (value fields, rename boxes) are ones whose reported geometry is right.
  'macos-w3c':
    ({ driver, executeProgram }) =>
    async ({ elementId, program, aimed }) => {
      if (aimed) {
        await executeProgram(requireProgram(program));
        return;
      }
      await clickMac2ControlById(driver, elementId);
    },
  'macos-native-pointer':
    ({ executeProgram }) =>
    async ({ program }) => {
      await executeProgram(requireProgram(program));
    },
  'appium-touch': ({ touchBinding }) => {
    if (touchBinding === undefined) {
      throw new Error(
        'appium-touch control activation requires its input binding',
      );
    }
    return async ({ elementId, program }) => {
      await touchBinding.performControlClick(
        requirePointerSource(requireProgram(program)),
        elementId,
      );
    };
  },
} satisfies Record<InputAdapterKey, ActivationHandlerFactory>);

const CONTROL_BOUNDS_RESOLVERS = {
  'web-bidi': (element) => domElementBounds(element as WebdriverIO.Element),
  'macos-native-pointer': (element) =>
    domElementBounds(element as WebdriverIO.Element),
  'macos-w3c': (element, driver) => driver.getElementRect(element.elementId),
  'appium-touch': (element, driver) => driver.getElementRect(element.elementId),
} satisfies Record<InputAdapterKey, BoundsResolver>;

/**
 * What the pointer would hit at a control's own point, when that is not the
 * control. A `null` hit names an aim outside the window entirely.
 */
interface PointerAimMiss {
  readonly unavailable?: boolean;
  readonly point: Readonly<{ x: number; y: number }>;
  readonly rect: ElementBounds;
  readonly viewport: Readonly<{ width: number; height: number }>;
  readonly hit: string | null;
}

/**
 * Bring a control the pointer AIMS AT into view, and settle on the point it
 * will be aimed at BEING the control's own.
 *
 * Scrolling alone was never that proof, and this is where a miss used to become
 * invisible: the point was taken from the control's rect and clicked, and
 * whether anything was there went unasked. Three ways it was not, all measured
 * on the Tokens panel while authoring seventeen Tokens in a row:
 *
 * - the control had walked BELOW THE FOLD as the list grew, so the aim landed
 *   outside the window and hit nothing at all;
 * - a floating affordance was painted OVER it: the panel's tools pill, pinned
 *   to the bottom-right of the list, covering the `+` of whichever type-group
 *   row happened to scroll under it;
 * - the overlay SCROLLBAR raised by the scroll this very function performs was
 *   still shown over the container's right edge, where a right-aligned control
 *   sits, and swallowed the point for about two seconds.
 *
 * None of the three raised anything. The test reported the CONSEQUENCE several
 * steps later, a panel that never opened, and the click into nothing was
 * nowhere in the story.
 *
 * So: scroll the minimum, and if the aim is already the control's own, leave
 * the view exactly as the test arranged it. Otherwise put the control in the
 * MIDDLE of its scroll port, which is what answers both a control against the
 * fold and one under something pinned to an edge, and then WAIT, without
 * scrolling again, since re-scrolling would keep re-raising the very scrollbar
 * that has to fade. A control that never becomes reachable is reported as
 * ITSELF, naming what the pointer would have hit instead.
 *
 * Only the control ITSELF, or something inside it, counts as reached. An
 * ANCESTOR does not, and that distinction is the whole of the third case
 * above: a shown overlay scrollbar is reported by the DOM as a hit on the
 * SCROLL CONTAINER, which is an ancestor of nearly everything it holds, so
 * treating ancestors as the control would call every obstructed aim a hit.
 */
/**
 * Put a control in view by ASKING THE DOCUMENT to scroll it there.
 *
 * Deliberately not `element.scrollIntoView()`. On desktop that command does not
 * call the DOM API at all: it measures a delta and performs a WHEEL ACTION at
 * the element's origin, and it only falls back to `Element.scrollIntoView` when
 * that action THROWS. In the packaged macOS app's WebView the wheel action is
 * accepted and scrolls nothing, so the fallback never runs and the control
 * stays exactly where it was, which is how a Token chip below the fold came to
 * be reported as "outside the window" 55 times in one run while the same chip
 * on web was reached without comment.
 *
 * A synthesized wheel gesture is also the wrong PRIMITIVE here. This function
 * is not reproducing a user's scrolling; it is establishing a precondition, and
 * a precondition wants the deterministic API rather than a gesture whose effect
 * has to be measured afterwards to be believed. `instant` for the same reason:
 * a smooth scroll would still be travelling when the aim is next measured.
 */
async function scrollControlIntoView(
  element: WebdriverIO.Element,
  block: 'nearest' | 'center',
): Promise<void> {
  await browser.execute(
    (target: HTMLElement, blockOption: 'nearest' | 'center') => {
      target.scrollIntoView({
        block: blockOption,
        inline: 'nearest',
        behavior: 'instant',
      });
    },
    element as unknown as HTMLElement,
    block,
  );
}

/**
 * Where inside a control to aim, in the order the aims are tried.
 *
 * The centre is what a person means by "click it", so it goes first and is
 * almost always the answer. The rest are there because a control can be
 * obstructed along ONE EDGE while the rest of it is perfectly clickable, and a
 * user in that position simply clicks the part they can see.
 *
 * The edge that matters here is the RIGHT one: the Tokens panel's overlay
 * scrollbar sits over its container's right edge, and a type group's `+` is
 * 20px wide and right-aligned there, so the centre of that button is under the
 * scrollbar and the button never becomes reachable. On the web that scrollbar
 * fades after about two seconds and the wait below outlived it; in the packaged
 * macOS app it does not fade at all, which is 13 authoring cases that could
 * never open their form.
 */
const AIM_CANDIDATES: readonly Readonly<{ x: number; y: number }>[] = [
  { x: 0.5, y: 0.5 },
  { x: 0.25, y: 0.5 },
  { x: 0.5, y: 0.25 },
  { x: 0.5, y: 0.75 },
];

/** The first aim inside the control that the DOM says reaches it. */
async function firstReachableAim(
  element: WebdriverIO.Element,
  requireAvailable: boolean,
): Promise<AimOutcome> {
  let lastMiss: PointerAimMiss | null = null;
  for (const relative of AIM_CANDIDATES) {
    const observation = await describePointerAim(
      element,
      relative,
      requireAvailable,
    );
    if (!('hit' in observation)) return { reached: observation.point };
    lastMiss = observation;
    if (observation.unavailable) break;
  }
  return { miss: lastMiss };
}

type AimOutcome =
  | {
      readonly reached: Readonly<{ x: number; y: number }>;
      readonly miss?: undefined;
    }
  | { readonly reached?: undefined; readonly miss: PointerAimMiss | null };

/**
 * Bring a control into view and settle on a point inside it that the pointer
 * will actually reach, then hand that point BACK.
 *
 * Returning it is the point of the exercise. This used to prove the centre was
 * reachable and leave the caller to compute a click point of its own, which was
 * the same centre only because both happened to choose it; the moment the proof
 * moved off centre the two would have parted company silently. A verified aim
 * that the click is guaranteed to use cannot do that.
 */
async function prepareControlForPointer(
  key: InputAdapterKey,
  element: ControlElement,
  keyboard: Pick<Keyboard, 'press'> | undefined,
  requireAvailable: boolean,
): Promise<
  Readonly<{ x: number; y: number }> | PreparedControlActivation | null
> {
  if (key !== 'web-bidi' && key !== 'macos-native-pointer') return null;
  const domElement = element as WebdriverIO.Element;
  // Order the native window in before observing its geometry.
  if (key === 'macos-native-pointer') {
    requireNativeRuntimeCommand(browser, 'crystalActivateMainWindow');
    await browser.crystalActivateMainWindow();
  }
  await scrollControlIntoView(domElement, 'nearest');
  // Layout in a sibling can move the control too. Observe its actual bounds,
  // then authorize the point, rather than predicting which animation affects it.
  if (key === 'macos-native-pointer') {
    try {
      await domElement.waitForStable({ timeout: POINTER_AIM_TIMEOUT_MS });
    } catch (error) {
      // WDIO uses animation frames, unavailable when another window fully
      // covers WKWebView. Read layout across native command turns instead.
      if (
        !(error instanceof Error) ||
        !error.message.includes('animations on an inactive tab')
      )
        throw error;
      let previous = await domElementBounds(domElement);
      await waitUntilValue(
        async () => observedValue(await domElementBounds(domElement)),
        (next) => {
          const stable =
            next.x === previous.x &&
            next.y === previous.y &&
            next.width === previous.width &&
            next.height === previous.height;
          previous = next;
          return stable;
        },
        {
          description: 'stable background control bounds',
          timeout: POINTER_AIM_TIMEOUT_MS,
        },
      );
    }
  }
  const near = await firstReachableAim(domElement, requireAvailable);
  if (near.reached !== undefined) return near.reached;

  // The field's value can be deliberately covered by a binding pill. Typing
  // needs focus, which normal Tab navigation can provide through that layout.
  if (keyboard !== undefined && !near.miss?.unavailable) {
    if (await canFocusControlWithKeyboard(domElement))
      return {
        activate: () =>
          focusControlWithKeyboard(
            domElement,
            keyboard,
            key === 'web-bidi'
              ? { next: 'Tab', previous: 'Shift+Tab' }
              : { next: 'Alt+Tab', previous: 'Alt+Shift+Tab' },
          ),
      };
  }

  await scrollControlIntoView(domElement, 'center');
  let settled: Readonly<{ x: number; y: number }> | null = null;
  await waitUntilValue(
    async () => {
      const outcome = await firstReachableAim(domElement, requireAvailable);
      if (outcome.reached !== undefined) {
        settled = outcome.reached;
        return observedValue(POINTER_AIM_REACHED);
      }
      return observedValue(describeMiss(outcome.miss));
    },
    (aim) => aim === POINTER_AIM_REACHED,
    {
      description: `the pointer to reach control ${JSON.stringify(element.elementId)}`,
      timeout: POINTER_AIM_TIMEOUT_MS,
    },
  );
  return settled;
}

/**
 * How long an unreachable control is given to become reachable. Generous enough
 * for a fading overlay scrollbar (~2s, measured) and short enough that a control
 * genuinely covered by something is reported long before the caller's own wait.
 */
const POINTER_AIM_TIMEOUT_MS = 5000;

/** What the wait settles ON: an aim that is the control's own. */
const POINTER_AIM_REACHED = 'the control itself';

/**
 * The aim in one sentence, so the harness's own timeout message carries the
 * diagnosis instead of a bare `false`.
 */
function describeMiss(miss: PointerAimMiss | null): string {
  if (miss === null) return POINTER_AIM_REACHED;
  const where = `point ${JSON.stringify(miss.point)} of rect ${JSON.stringify(miss.rect)} in viewport ${JSON.stringify(miss.viewport)}`;
  return miss.hit === null
    ? `nothing at ${where}: it is outside the window`
    : `${miss.hit} painted over ${where}`;
}

/**
 * The name of this question, passed to the page.
 *
 * A control element is asked TWO things through the same `execute` channel (its
 * bounds, and what the pointer would hit at them) and the call itself says
 * which only by the function it carries. Naming the question is what lets a fake
 * DOM answer the one it was asked instead of returning its bounds to both.
 */
export const POINTER_AIM_QUESTION = 'pointer-aim';

/** The hit-tested point, or the obstruction explaining why it is unreachable. */
async function describePointerAim(
  element: WebdriverIO.Element,
  relative: Readonly<{ x: number; y: number }>,
  requireAvailable: boolean,
): Promise<
  PointerAimMiss | Readonly<{ point: Readonly<{ x: number; y: number }> }>
> {
  const serialized = await element.execute(
    (
      domElement,
      _question: string,
      at: { x: number; y: number; requireAvailable: boolean },
    ) => {
      const rect = domElement.getBoundingClientRect();
      // Hit-test the same integer coordinates the physical input program uses.
      const point = {
        x: Math.round(rect.x + rect.width * at.x),
        y: Math.round(rect.y + rect.height * at.y),
      };
      const hit = document.elementFromPoint(point.x, point.y);
      // Window activation can refresh authority after the caller's earlier wait.
      // A geometrically reached but unavailable action cannot authorize input.
      const unavailable =
        at.requireAvailable &&
        domElement.closest(':disabled, [aria-disabled="true"]') !== null;
      if (!unavailable && hit !== null && domElement.contains(hit))
        return JSON.stringify({ point });
      return JSON.stringify({
        point,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        unavailable,
        hit: unavailable
          ? 'the control is semantically unavailable'
          : hit === null
            ? null
            : `<${hit.localName}${hit.getAttribute('aria-label') === null ? '' : ` aria-label=${JSON.stringify(hit.getAttribute('aria-label'))}`}>`,
      });
    },
    POINTER_AIM_QUESTION,
    { ...relative, requireAvailable },
  );
  const parsed: unknown = JSON.parse(serialized);
  return parsed as
    PointerAimMiss | Readonly<{ point: Readonly<{ x: number; y: number }> }>;
}

const MAC2_AIMED_CONTROL_BOTTOM_EDGE_FRACTION = 0.2;
const MAC2_MENU_ITEM_INSET = 12;

function mac2MenuItemPoint(bounds: ElementBounds) {
  // A submenu trigger can report bounds containing its open submenu. Its
  // leading/top edges still describe the row itself, so aim at a small inset
  // instead of a fraction of the inflated rectangle.
  return pointInBounds(bounds, {
    x: Math.min(0.5, MAC2_MENU_ITEM_INSET / Math.max(bounds.width, 1)),
    y: Math.min(0.5, MAC2_MENU_ITEM_INSET / Math.max(bounds.height, 1)),
  });
}

/**
 * Bring a control inside the scroll container the CALLER NAMED, and return its
 * settled bounds.
 *
 * Mac2 cannot execute browser JavaScript, and XCTest scroll gestures against a
 * WebKit AX group are accepted without moving its DOM scroll region. The fixed
 * native page-runtime operation supplies that missing deterministic
 * precondition: scroll the exact accessible control into view, then let XCTest
 * perform the real click.
 *
 * Returning the bounds keeps activation to the geometry the control exposed
 * before the click gesture begins.
 */
async function scrollMac2ControlIntoView(
  element: ControlElement,
  driver: WebdriverIO.Browser,
  scrollContainer: ControlElement,
  aimed: boolean,
): Promise<ElementBounds> {
  const viewport = await driver.getElementRect(scrollContainer.elementId);
  const aimedBottom =
    viewport.y +
    viewport.height * (1 - MAC2_AIMED_CONTROL_BOTTOM_EDGE_FRACTION);
  const isVisible = (bounds: ElementBounds): boolean => {
    if (aimed) {
      const centerY = bounds.y + bounds.height / 2;
      return centerY >= viewport.y && centerY <= aimedBottom;
    }
    return (
      bounds.y >= viewport.y &&
      bounds.y + bounds.height <= viewport.y + viewport.height
    );
  };
  const initialBounds = await driver.getElementRect(element.elementId);
  const initialCenterX = initialBounds.x + initialBounds.width / 2;
  if (
    initialCenterX < viewport.x ||
    initialCenterX > viewport.x + viewport.width
  ) {
    return initialBounds;
  }
  if (isVisible(initialBounds)) return initialBounds;

  const controlName = await driver.getElementAttribute(
    element.elementId,
    'title',
  );
  if (typeof controlName !== 'string' || controlName.trim().length === 0) {
    throw new Error(
      `Mac2 control ${JSON.stringify(element.elementId)} has no accessible title for page-runtime scrolling`,
    );
  }
  requireNativeRuntimeCommand(driver, 'crystalScrollAccessibleControlIntoView');
  await driver.crystalScrollAccessibleControlIntoView({
    controlName,
    x: initialBounds.x + initialBounds.width / 2,
    y: initialBounds.y + initialBounds.height / 2,
  });

  // A named Mac2 activation is addressed by element id, not by geometry.
  // XCTest can retain the pre-scroll AX rect for that id even after the page
  // runtime has centered the DOM row; rejecting that stale rect prevents the
  // real accessibility click from being attempted. Aimed controls are
  // different: their post-scroll point is the click target, so they still
  // require freshly verified visible bounds below.
  if (!aimed) return initialBounds;

  const bounds = await driver.getElementRect(element.elementId);
  if (isVisible(bounds)) return bounds;
  throw new Error(
    `Mac2 control ${JSON.stringify(element.elementId)} remained outside its scroll container after page-runtime scrolling: ${JSON.stringify(bounds)}`,
  );
}

export function createControlActivation(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  options: Parameters<ActivationHandlerFactory>[0],
): ControlActivation {
  const key = inputAdapterKey(target, automationProfile, 'pointer');
  const activate = ACTIVATION_HANDLERS[key](options);
  const resolveBounds = CONTROL_BOUNDS_RESOLVERS[key];
  return Object.freeze({
    async prepare(
      element: ControlElement,
      activationOptions: ControlActivationOptions = {},
    ): Promise<PreparedControlActivation> {
      const needsTextFocus =
        activationOptions.mustBeAimed === 'takes-focus' &&
        activationOptions.button !== 'secondary' &&
        (activationOptions.whileHolding?.length ?? 0) === 0;
      const verifiedAim = await prepareControlForPointer(
        key,
        element,
        // Covered editable fields may use the profile's real form-navigation
        // keys; activation verifies that the requested field owns focus.
        needsTextFocus && (key === 'web-bidi' || key === 'macos-native-pointer')
          ? createKeyboard(options.executeProgram)
          : undefined,
        activationOptions.button !== 'secondary',
      );
      if (verifiedAim !== null && 'activate' in verifiedAim) return verifiedAim;
      // Scrolling happens only inside a container the caller named; see
      // `scrollMac2ControlIntoView` for why nothing else is scrolled.
      const aimed =
        activationOptions.mustBeAimed !== undefined ||
        activationOptions.button === 'secondary' ||
        (activationOptions.whileHolding?.length ?? 0) > 0;
      const scrollContainer = activationOptions.scrollContainer;
      const scrolledBounds =
        key === 'macos-w3c' && scrollContainer !== undefined
          ? await scrollMac2ControlIntoView(
              element,
              options.driver,
              scrollContainer,
              aimed,
            )
          : undefined;
      // A named click needs no point, so it reads no geometry: an Appium
      // `getElementRect` costs ~190ms and would be spent on an answer nobody
      // consults.
      const aims = key !== 'macos-w3c' || aimed;
      let program: InputProgram | undefined;
      if (aims) {
        let point: ViewportPoint;
        if (verifiedAim !== null) {
          // The document already measured and hit-tested this exact point.
          point = viewportPoint(verifiedAim.x, verifiedAim.y);
        } else {
          const bounds =
            scrolledBounds ?? (await resolveBounds(element, options.driver));
          point =
            key === 'macos-w3c' && activationOptions.mustBeAimed === 'menu-item'
              ? mac2MenuItemPoint(bounds)
              : pointInBounds(bounds);
        }
        const held = { whileHolding: activationOptions.whileHolding };
        program =
          activationOptions.button === 'secondary'
            ? rightClickGesture(point, held)
            : clickGesture(point, held);
      }
      const request = Object.freeze({
        elementId: element.elementId,
        program,
        aimed,
      });
      return Object.freeze({
        async activate(): Promise<void> {
          await activate(request);
        },
      });
    },
  });
}
