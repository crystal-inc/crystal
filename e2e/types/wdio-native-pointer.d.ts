import type {
  NativePerformSuccess,
  NativePointerProgramRequest,
  NativeReleaseSuccess,
} from "../services/nativePointer/protocol.ts";

declare global {
  namespace WebdriverIO {
    interface Browser {
      glazePerformNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess>;
      glazeReleaseNativePointer(): Promise<NativeReleaseSuccess>;
    }
  }
}

export {};
