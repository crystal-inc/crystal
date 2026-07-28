import type {
  NativeRuntimeAck,
  NativeRuntimeIdentity,
  NativeSessionStorageFaultRequest,
  NativeSessionStorageFaults,
  NativeSessionStorageValue,
} from "./runtimeProtocol.ts";

export interface NativeRuntimeCommands {
  glazeGetNativeRuntimeIdentity(): Promise<NativeRuntimeIdentity>;
  glazeReloadMainWebview(): Promise<NativeRuntimeAck>;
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
