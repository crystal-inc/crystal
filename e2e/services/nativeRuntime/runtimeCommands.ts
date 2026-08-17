import type {
  NativeRuntimeAck,
  NativeAccessibleControlActivationRequest,
  NativeAccessibleControlValue,
  NativeRuntimeIdentity,
  NativeSessionStorageFaultRequest,
  NativeSessionStorageFaults,
  NativeSessionStorageValue,
} from "./runtimeProtocol.ts";

export interface NativeRendererPixel {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface NativeRuntimeCommands {
  glazeGetNativeRuntimeIdentity(): Promise<NativeRuntimeIdentity>;
  glazeReloadMainWebview(): Promise<NativeRuntimeAck>;
  glazeActivateAccessibleControl(
    request: NativeAccessibleControlActivationRequest,
  ): Promise<NativeRuntimeAck>;
  glazeReadAccessibleControlValue(
    name: string,
  ): Promise<NativeAccessibleControlValue>;
  glazeGetSessionStorageItem(key: string): Promise<NativeSessionStorageValue>;
  glazeSetSessionStorageItem(
    key: string,
    value: string,
  ): Promise<NativeRuntimeAck>;
  glazeRemoveSessionStorageItem(key: string): Promise<NativeRuntimeAck>;
  glazeEnableSessionStorageFaults(
    faults: NativeSessionStorageFaultRequest,
  ): Promise<NativeSessionStorageFaults>;
  glazeRestoreSessionStorageFaults(): Promise<NativeSessionStorageFaults>;
  glazeSampleRendererPixel(x: number, y: number): Promise<NativeRendererPixel>;
}

export function requireNativeRuntimeCommand<
  Driver extends object,
  Name extends keyof NativeRuntimeCommands,
>(
  driver: Driver,
  name: Name,
): asserts driver is Driver & Pick<NativeRuntimeCommands, Name> {
  const command: unknown = Reflect.get(driver, name);
  if (typeof command !== "function") {
    throw new Error(`macOS E2E runtime driver is missing ${name}`);
  }
}
