import type {
  NativePerformSuccess,
  NativePointerProgramRequest,
  NativeReleaseSuccess,
} from './pointerProtocol.ts';

export interface NativePointerCommands {
  crystalBeginNativePointer(
    request: NativePointerProgramRequest,
  ): Promise<NativePerformSuccess>;
  crystalPerformNativePointer(
    request: NativePointerProgramRequest,
  ): Promise<NativePerformSuccess>;
  crystalReleaseNativePointer(): Promise<NativeReleaseSuccess>;
}

export function requireNativePointerCommand<
  Driver extends object,
  Name extends keyof NativePointerCommands,
>(
  driver: Driver,
  name: Name,
): asserts driver is Driver & Pick<NativePointerCommands, Name> {
  const command: unknown = Reflect.get(driver, name);
  if (typeof command !== 'function') {
    throw new Error(`macOS input driver is missing ${name}`);
  }
}
