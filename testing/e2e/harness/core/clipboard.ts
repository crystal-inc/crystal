import {
  waitForUniqueByAccessibleName,
} from "./accessibility/element.ts";
import { browser } from "@wdio/globals";

import { requireNativeRuntimeCommand } from "../../services/nativeRuntime/runtimeCommands.ts";
import type { Input } from "./input/input.ts";
import { accessibilityAdapterKey } from "./runtime/adapters.ts";
import type { AutomationProfile } from "./runtime/automationProfile.ts";
import type { E2ETarget } from "./runtime/target.ts";

const CLIPBOARD_PAYLOAD_NAME = "E2E external clipboard payload";
const STAGE_CLIPBOARD_NAME = "Stage E2E external clipboard payload";

export interface ExternalClipboardPayload {
  readonly plainText: string;
  readonly html: string;
}

export interface ClipboardHarness {
  stageExternal(payload: ExternalClipboardPayload): Promise<void>;
  paste(): Promise<void>;
}

export function createClipboard(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): ClipboardHarness {
  return {
    async stageExternal(payload): Promise<void> {
      const serialized = JSON.stringify(payload);
      if (accessibilityAdapterKey(target, automationProfile) === "web-aria") {
        const control = await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          CLIPBOARD_PAYLOAD_NAME,
        );
        await control.setValue(serialized);
        await input.clickControl(
          await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            STAGE_CLIPBOARD_NAME,
          ),
        );
      } else {
        requireNativeRuntimeCommand(
          browser,
          "crystalActivateAccessibleControl",
        );
        await browser.crystalActivateAccessibleControl({
          controlName: STAGE_CLIPBOARD_NAME,
          textInput: {
            name: CLIPBOARD_PAYLOAD_NAME,
            value: serialized,
          },
        });
      }
    },
    async paste(): Promise<void> {
      await input.keyboard.press("Meta+v");
    },
  };
}
