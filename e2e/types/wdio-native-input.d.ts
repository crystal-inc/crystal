import type {
  NativePerformSuccess,
  NativePointerProgramRequest,
  NativeReleaseSuccess,
} from "../services/nativeInput/protocol.ts";

declare global {
  namespace WebdriverIO {
    interface Browser {
      glazePerformNativeInput(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess>;
      glazeReleaseNativeInput(): Promise<NativeReleaseSuccess>;
    }
  }
}

export {};
