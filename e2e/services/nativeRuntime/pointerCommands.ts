import type {
  NativePerformSuccess,
  NativePointerProgramRequest,
  NativeReleaseSuccess,
} from "./pointerProtocol.ts";

export interface NativePointerCommands {
  glazeBeginNativePointer(
    request: NativePointerProgramRequest,
  ): Promise<NativePerformSuccess>;
  glazePerformNativePointer(
    request: NativePointerProgramRequest,
  ): Promise<NativePerformSuccess>;
  glazeReleaseNativePointer(): Promise<NativeReleaseSuccess>;
}

export function requireNativePointerCommand<
  Driver extends object,
  Name extends keyof NativePointerCommands,
>(
  driver: Driver,
  name: Name,
): asserts driver is Driver & Pick<NativePointerCommands, Name> {
  const command: unknown = Reflect.get(driver, name);
  if (typeof command !== "function") {
    throw new Error(`macOS input driver is missing ${name}`);
  }
}
