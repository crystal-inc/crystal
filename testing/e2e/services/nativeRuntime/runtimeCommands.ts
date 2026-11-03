import type { OnboardingState } from './onboardingState.ts';
import type {
  CanvasPointerReceiptRequest,
  CanvasPointerReceiptResult,
} from './canvasPointerReceipt.ts';
import type {
  SceneNodeSizeRequest,
  SceneNodeSizeResult,
} from './sceneNodeSize.ts';
import type { LayerWindowRequest, LayerWindowResult } from './layerWindow.ts';
import type {
  NativeRuntimeAck,
  NativeAccessibleControlActivationRequest,
  NativeAccessibleControlScrollRequest,
  NativeAccessibleControlValue,
  NativeRuntimeIdentity,
  NativeSessionStorageFaultRequest,
  NativeSessionStorageFaults,
  NativeSessionStorageValue,
} from './runtimeProtocol.ts';

export interface NativeRendererPixel {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface NativeRuntimeCommands {
  crystalObserveOnboardingState(): Promise<OnboardingState>;
  crystalCanvasPointerReceipt(
    request: CanvasPointerReceiptRequest,
  ): Promise<CanvasPointerReceiptResult>;
  crystalSceneNodeLocalSize(
    request: SceneNodeSizeRequest,
  ): Promise<SceneNodeSizeResult>;
  crystalLayerWindow(request: LayerWindowRequest): Promise<LayerWindowResult>;
  crystalActivateMainWindow(): Promise<void>;
  crystalGetNativeRuntimeIdentity(): Promise<NativeRuntimeIdentity>;
  crystalReloadMainWebview(): Promise<NativeRuntimeAck>;
  crystalActivateAccessibleControl(
    request: NativeAccessibleControlActivationRequest,
  ): Promise<NativeRuntimeAck>;
  crystalScrollAccessibleControlIntoView(
    request: NativeAccessibleControlScrollRequest,
  ): Promise<NativeRuntimeAck>;
  crystalReadAccessibleControlValue(
    name: string,
  ): Promise<NativeAccessibleControlValue>;
  crystalGetSessionStorageItem(key: string): Promise<NativeSessionStorageValue>;
  crystalSetSessionStorageItem(
    key: string,
    value: string,
  ): Promise<NativeRuntimeAck>;
  crystalRemoveSessionStorageItem(key: string): Promise<NativeRuntimeAck>;
  crystalEnableSessionStorageFaults(
    faults: NativeSessionStorageFaultRequest,
  ): Promise<NativeSessionStorageFaults>;
  crystalRestoreSessionStorageFaults(): Promise<NativeSessionStorageFaults>;
  crystalSampleRendererPixel(
    x: number,
    y: number,
  ): Promise<NativeRendererPixel>;
}

export function requireNativeRuntimeCommand<
  Driver extends object,
  Name extends keyof NativeRuntimeCommands,
>(
  driver: Driver,
  name: Name,
): asserts driver is Driver & Pick<NativeRuntimeCommands, Name> {
  const command: unknown = Reflect.get(driver, name);
  if (typeof command !== 'function') {
    throw new Error(`macOS E2E runtime driver is missing ${name}`);
  }
}
