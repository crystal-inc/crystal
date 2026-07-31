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

export interface ControlElement {
  readonly elementId: string;
}

interface ControlActivation {
  prepare(element: ControlElement): Promise<PreparedControlActivation>;
}

interface ActivationRequest {
  readonly elementId: string;
  readonly program: InputProgram;
}

type ActivationHandler = (request: ActivationRequest) => Promise<void>;
type BoundsResolver = (
  element: ControlElement,
  driver: WebdriverIO.Browser,
) => Promise<Readonly<{ x: number; y: number; width: number; height: number }>>;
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
    ({ driver }) =>
    async ({ elementId }) => {
      await driver.execute("macos: click", { elementId });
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

export function createControlActivation(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  options: Parameters<ActivationHandlerFactory>[0],
): ControlActivation {
  const key = inputAdapterKey(target, automationProfile, "pointer");
  const activate = ACTIVATION_HANDLERS[key](options);
  const resolveBounds = CONTROL_BOUNDS_RESOLVERS[key];
  return Object.freeze({
    async prepare(element: ControlElement): Promise<PreparedControlActivation> {
      await prepareControlForPointer(key, element);
      const point = pointInBounds(await resolveBounds(element, options.driver));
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
