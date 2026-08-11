import type { InputAdapterKey } from "../runtime/adapters.ts";
import { inputAdapterKey } from "../runtime/adapters.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";
import type { E2ETarget } from "../runtime/target.ts";
import { domElementBounds } from "../accessibility/element.ts";
import { clickGesture } from "./gesture.ts";
import { clickMac2ControlById } from "./transport/mac2.ts";
import type { InputBinding } from "./binding.ts";
import type { InputProgramExecutor } from "./composer.ts";
import {
  encodeW3cInputProgram,
  type W3cPointerInputSource,
} from "./encoding/w3c.ts";
import type { InputProgram } from "./program.ts";
import { pointInBounds } from "./geometry.ts";

interface PreparedControlActivation {
  activate(): Promise<void>;
}

export interface ControlActivationOptions {
  readonly scrollContainer?: ControlElement;
  /**
   * Why this control cannot be reached by NAME, when it cannot.
   *
   * On Mac2 a control is normally activated through the accessibility bridge by
   * naming it, which asks nothing of its reported geometry — see the handler
   * table below for why that matters. Two kinds of control are not reachable
   * that way, and each says which it is:
   *
   * - `'takes-focus'` — typing follows the click. Naming activates a web input
   *   without moving focus into it, so the keystrokes would go nowhere.
   * - `'menu-item'` — the bridge does not activate a menu item by name at all:
   *   measured, the menu stayed open and the item never fired.
   *
   * Either way the click is aimed at a point instead, which is only sound where
   * the reported geometry is the control's own.
   */
  readonly mustBeAimed?: 'takes-focus' | 'menu-item';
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
  /** Absent when the control is named rather than aimed at — see the handlers. */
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
    throw new Error("This control activation aims at a point and has none");
  }
  return program;
}

function requirePointerSource(program: InputProgram): W3cPointerInputSource {
  const sources = encodeW3cInputProgram(program);
  const [source] = sources;
  if (sources.length !== 1 || source?.type !== "pointer") {
    throw new Error("Control activation requires one pointer source");
  }
  return source;
}

const ACTIVATION_HANDLERS = Object.freeze({
  "web-bidi":
    ({ executeProgram }) =>
    async ({ program }) => {
      await executeProgram(requireProgram(program));
    },
  // A CONTROL IS NAMED; A POINT IS AIMED AT — and on Mac2 the choice is forced.
  //
  // The native accessibility bridge reports geometry for a web control that is
  // not always the control's own: measured, a 32pt square button reported 174pt
  // wide, inflated leftward across the menu triggers preceding it, right edge
  // correct and left edge not, while the buttons that ARE menus reported their
  // true width. A point derived from such a rect lands on a neighbouring control
  // — silently, and only on this profile.
  //
  // So an activation-only control is NAMED: XCTest sends a real click to the
  // real control, and it is the only party that knows where the control is. A
  // control that must end up holding keyboard focus is AIMED AT, because naming
  // one activates it without moving focus into a web input, and those controls
  // (value fields, rename boxes) are ones whose reported geometry is right.
  "macos-w3c":
    ({ driver, executeProgram }) =>
    async ({ elementId, program, aimed }) => {
      if (aimed) {
        await executeProgram(requireProgram(program));
        return;
      }
      await clickMac2ControlById(driver, elementId);
    },
  "macos-native-pointer":
    ({ executeProgram }) =>
    async ({ program }) => {
      await executeProgram(requireProgram(program));
    },
  "appium-touch": ({ touchBinding }) => {
    if (touchBinding === undefined) {
      throw new Error(
        "appium-touch control activation requires its input binding",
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
  "web-bidi": (element) =>
    domElementBounds(element as WebdriverIO.Element),
  "macos-native-pointer": (element) =>
    domElementBounds(element as WebdriverIO.Element),
  "macos-w3c": (element, driver) =>
    driver.getElementRect(element.elementId),
  "appium-touch": (element, driver) =>
    driver.getElementRect(element.elementId),
} satisfies Record<InputAdapterKey, BoundsResolver>;

async function prepareControlForPointer(
  key: InputAdapterKey,
  element: ControlElement,
): Promise<void> {
  if (key !== "web-bidi" && key !== "macos-native-pointer") return;
  await (element as WebdriverIO.Element).scrollIntoView({
    block: "nearest",
    inline: "nearest",
  });
}

const MAC2_SCROLL_ATTEMPTS = 4;
const MAC2_SCROLL_CONTAINER_INSET = 16;
const MAC2_MENU_ITEM_INSET = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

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
 * Bring a control inside the scroll container the CALLER NAMED, and return the
 * bounds the loop last measured.
 *
 * Only a named container is scrolled, and that is the whole rule. A wheel event
 * is dispatched at a POINT, so scrolling "the window" means firing one wherever
 * the control happens to be — over the document, for anything the window cannot
 * scroll. The document scrolls: a control in the application's own chrome could
 * never be brought into the band, so four wheel events went into the document
 * instead and moved what the test was about to measure. A caller that knows its
 * control lives in a scrollable region names it; nothing else is guessed at.
 *
 * Returning the bounds keeps the activation to ONE geometry round-trip: an
 * Appium `getElementRect` costs ~190ms, and asking again for the rect this loop
 * has already measured would both double that cost and reopen a window in which
 * the control could move between the check and the click point.
 */
async function scrollMac2ControlIntoView(
  element: ControlElement,
  driver: WebdriverIO.Browser,
  scrollContainer: ControlElement,
  reach: 'must-be-reachable' | 'reach-if-possible',
): Promise<ElementBounds> {
  const viewport = await driver.getElementRect(scrollContainer.elementId);
  const top = viewport.y + MAC2_SCROLL_CONTAINER_INSET;
  const bottom = viewport.y + viewport.height - MAC2_SCROLL_CONTAINER_INSET;
  const left = viewport.x + MAC2_SCROLL_CONTAINER_INSET;
  const right = viewport.x + viewport.width - MAC2_SCROLL_CONTAINER_INSET;

  for (let attempt = 0; attempt < MAC2_SCROLL_ATTEMPTS; attempt += 1) {
    const bounds = await driver.getElementRect(element.elementId);
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    if (centerY >= top && centerY <= bottom) {
      return bounds;
    }

    // Dispatch the wheel inside the container, at the edge the control is
    // hiding beyond, so the event reaches the container's own scroller.
    const targetY = centerY < top ? top : bottom;
    await driver.execute('macos: scroll', {
      x: Math.round(clamp(centerX, left, right)),
      y: Math.round(targetY),
      deltaX: 0,
      deltaY: Math.round(targetY - centerY),
    });
  }

  const bounds = await driver.getElementRect(element.elementId);
  if (reach === 'reach-if-possible') {
    return bounds;
  }
  throw new Error(
    `Mac2 control ${JSON.stringify(element.elementId)} remained outside its scroll container after ${MAC2_SCROLL_ATTEMPTS} scroll attempts: ${JSON.stringify(bounds)}`,
  );
}

export function createControlActivation(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  options: Parameters<ActivationHandlerFactory>[0],
): ControlActivation {
  const key = inputAdapterKey(target, automationProfile, "pointer");
  const activate = ACTIVATION_HANDLERS[key](options);
  const resolveBounds = CONTROL_BOUNDS_RESOLVERS[key];
  return Object.freeze({
    async prepare(
      element: ControlElement,
      activationOptions: ControlActivationOptions = {},
    ): Promise<PreparedControlActivation> {
      await prepareControlForPointer(key, element);
      // Scrolling happens only inside a container the caller named — see
      // `scrollMac2ControlIntoView` for why nothing else is scrolled. Failing to
      // get the control there is an ERROR only when a point will be aimed at it,
      // since a point can only be aimed where the control actually is; a named
      // control is clicked wherever it sits.
      const aimed = activationOptions.mustBeAimed !== undefined;
      const scrollContainer = activationOptions.scrollContainer;
      const scrolledBounds =
        key === 'macos-w3c' && scrollContainer !== undefined
          ? await scrollMac2ControlIntoView(
              element,
              options.driver,
              scrollContainer,
              aimed ? 'must-be-reachable' : 'reach-if-possible',
            )
          : undefined;
      // A named click needs no point, so it reads no geometry: an Appium
      // `getElementRect` costs ~190ms and would be spent on an answer nobody
      // consults.
      const aims = key !== 'macos-w3c' || aimed;
      let program: InputProgram | undefined;
      if (aims) {
        const bounds =
          scrolledBounds ?? (await resolveBounds(element, options.driver));
        const point =
          key === 'macos-w3c' && activationOptions.mustBeAimed === 'menu-item'
            ? mac2MenuItemPoint(bounds)
            : pointInBounds(
                bounds,
                // Left of centre on Mac2: a property row's control sits at the
                // start of its row, and the row is what the tree names.
                key === 'macos-w3c' ? { x: 0.25, y: 0.5 } : undefined,
              );
        program = clickGesture(point);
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
