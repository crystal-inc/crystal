import type { InputAdapterKey } from "../runtime/adapters.ts";
import { inputAdapterKey } from "../runtime/adapters.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";
import type { E2ETarget } from "../runtime/target.ts";
import { domElementBounds } from "../accessibility/element.ts";
import { clickGesture } from "./gesture.ts";
import type { InputBinding } from "./binding.ts";
import type { InputProgramExecutor } from "./composer.ts";
import {
  encodeW3cInputProgram,
  type W3cPointerInputSource,
} from "./encoding/w3c.ts";
import type { InputProgram, ViewportPoint } from "./program.ts";
import { pointInBounds } from "./geometry.ts";

interface PreparedControlActivation {
  readonly point: ViewportPoint;
  activate(): Promise<void>;
}

export interface ControlActivationOptions {
  readonly scrollContainer?: ControlElement;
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
  readonly program: InputProgram;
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
      await executeProgram(program);
    },
  "macos-w3c":
    ({ executeProgram }) =>
    async ({ program }) => {
      await executeProgram(program);
    },
  "macos-native-pointer":
    ({ executeProgram }) =>
    async ({ program }) => {
      await executeProgram(program);
    },
  "appium-touch": ({ touchBinding }) => {
    if (touchBinding === undefined) {
      throw new Error(
        "appium-touch control activation requires its input binding",
      );
    }
    return async ({ elementId, program }) => {
      await touchBinding.performControlClick(
        requirePointerSource(program),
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

const MAC2_HORIZONTAL_SCROLL_MARGIN = 16;
const MAC2_VERTICAL_SCROLL_MARGIN = 80;
const MAC2_BOTTOM_EDGE_CLICK_TOLERANCE = 24;
const MAC2_TOP_SCROLL_POINTER_INSET = 80;
const MAC2_SCROLL_ATTEMPTS = 4;
const MAC2_SCROLL_CONTAINER_INSET = 16;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Bring a Mac2 control inside the clickable viewport and return the bounds that
 * were just verified to be there. Returning them is what keeps the activation to
 * ONE geometry round-trip: an Appium `getElementRect` costs ~190ms, and asking
 * again for the rect this loop has already measured would both double that cost
 * and reintroduce a window where the control could move between the check and
 * the click point.
 */
async function scrollMac2ControlIntoView(
  element: ControlElement,
  driver: WebdriverIO.Browser,
  scrollContainer?: ControlElement,
): Promise<ElementBounds> {
  const viewport =
    scrollContainer === undefined
      ? await driver.getWindowRect()
      : await driver.getElementRect(scrollContainer.elementId);
  const verticalInset =
    scrollContainer === undefined
      ? MAC2_VERTICAL_SCROLL_MARGIN
      : MAC2_SCROLL_CONTAINER_INSET;
  const horizontalInset =
    scrollContainer === undefined
      ? MAC2_HORIZONTAL_SCROLL_MARGIN
      : MAC2_SCROLL_CONTAINER_INSET;
  const bottomTolerance =
    scrollContainer === undefined ? MAC2_BOTTOM_EDGE_CLICK_TOLERANCE : 0;
  const top = viewport.y + verticalInset;
  const bottom = viewport.y + viewport.height - verticalInset;
  const left = viewport.x + horizontalInset;
  const right = viewport.x + viewport.width - horizontalInset;

  for (let attempt = 0; attempt < MAC2_SCROLL_ATTEMPTS; attempt += 1) {
    const bounds = await driver.getElementRect(element.elementId);
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    if (
      centerY >= top &&
      centerY <= bottom + bottomTolerance
    ) {
      return bounds;
    }

    // The top clickable boundary overlaps the app chrome. An upward-hidden
    // control therefore needs its wheel event dispatched farther inside the
    // content area so the event reaches the control's scroll container.
    const targetY =
      centerY < top
        ? Math.min(top + MAC2_TOP_SCROLL_POINTER_INSET, bottom)
        : bottom;
    await driver.execute('macos: scroll', {
      x: Math.round(clamp(centerX, left, right)),
      y: Math.round(targetY),
      deltaX: 0,
      deltaY: Math.round(targetY - centerY),
    });
  }

  const bounds = await driver.getElementRect(element.elementId);
  throw new Error(
    `Mac2 control ${JSON.stringify(element.elementId)} remained outside the clickable window after ${MAC2_SCROLL_ATTEMPTS} scroll attempts: ${JSON.stringify(bounds)}`,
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
      const scrolledBounds =
        key === 'macos-w3c'
          ? await scrollMac2ControlIntoView(
              element,
              options.driver,
              activationOptions.scrollContainer,
            )
          : undefined;
      const point = pointInBounds(
        scrolledBounds ?? (await resolveBounds(element, options.driver)),
        key === 'macos-w3c' ? { x: 0.25, y: 0.5 } : undefined,
      );
      const request = Object.freeze({
        elementId: element.elementId,
        program: clickGesture(point),
      });
      return Object.freeze({
        point,
        async activate(): Promise<void> {
          await activate(request);
        },
      });
    },
  });
}
