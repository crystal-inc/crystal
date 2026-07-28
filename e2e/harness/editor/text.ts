import { waitForUniqueByAccessibleName } from "../core/accessibility/element.ts";
import type { Keyboard } from "../core/input/keyboard.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import type { E2ETarget } from "../core/runtime/target.ts";

export interface TextEditorHarness {
  waitForActive(): Promise<void>;
  type(text: string): Promise<void>;
}

export function createTextEditor(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  keyboard: Keyboard,
): TextEditorHarness {
  async function waitForActive(): Promise<void> {
    await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      "Text editor",
    );
  }

  return {
    waitForActive,
    async type(text: string): Promise<void> {
      if (text.length === 0) {
        throw new Error("Text typing requires non-empty text");
      }
      await waitForActive();
      await keyboard.type(text);
    },
  };
}
