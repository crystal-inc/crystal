import type { InputAdapterKey } from "./adapters.ts";
import { clickGesture } from "./gesture.ts";
import type { InputBinding } from "./inputBinding.ts";
import type { InputSequenceExecutor } from "./inputComposer.ts";
import type {
  InputSequence,
  PointerSequenceInputSource,
  ViewportPoint,
} from "./inputSequence.ts";
import { pointInBounds } from "./pointerGeometry.ts";

interface PreparedControlActivation {
  readonly point: ViewportPoint;
  activate(): Promise<void>;
}

interface ControlActivation {
  prepare(element: WebdriverIO.Element): Promise<PreparedControlActivation>;
}

interface ActivationRequest {
  readonly elementId: string;
  readonly sequence: InputSequence;
}

type ActivationHandler = (request: ActivationRequest) => Promise<void>;
type ActivationHandlerFactory = (options: {
  readonly driver: WebdriverIO.Browser;
  readonly executeSequence: InputSequenceExecutor;
  readonly touchBinding?: InputBinding;
}) => ActivationHandler;

function requirePointerSource(
  sequence: InputSequence,
): PointerSequenceInputSource {
  const [source] = sequence.sources;
  if (sequence.sources.length !== 1 || source?.type !== "pointer") {
    throw new Error("Control activation requires one pointer source");
  }
  return source;
}

const ACTIVATION_HANDLERS = Object.freeze({
  "web-bidi":
    ({ executeSequence }) =>
    async ({ sequence }) => {
      await executeSequence(sequence);
    },
  "macos-w3c":
    ({ driver }) =>
    async ({ elementId }) => {
      await driver.execute("macos: click", { elementId });
    },
  "appium-touch": ({ touchBinding }) => {
    if (touchBinding === undefined) {
      throw new Error(
        "appium-touch control activation requires its input binding",
      );
    }
    return async ({ elementId, sequence }) => {
      await touchBinding.performControlClick(
        requirePointerSource(sequence),
        elementId,
      );
    };
  },
} satisfies Record<InputAdapterKey, ActivationHandlerFactory>);

export function createControlActivation(
  key: InputAdapterKey,
  options: Parameters<ActivationHandlerFactory>[0],
): ControlActivation {
  const activate = ACTIVATION_HANDLERS[key](options);
  return Object.freeze({
    async prepare(
      element: WebdriverIO.Element,
    ): Promise<PreparedControlActivation> {
      const point = pointInBounds(
        await options.driver.getElementRect(element.elementId),
      );
      const request = Object.freeze({
        elementId: element.elementId,
        sequence: clickGesture(point),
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
