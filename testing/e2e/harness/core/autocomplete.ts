import { waitForUniqueByAccessibleName } from "./accessibility/element.ts";
import type { Input } from "./input/input.ts";
import { accessibilityAdapterKey } from "./runtime/adapters.ts";
import type { AutomationProfile } from "./runtime/automationProfile.ts";
import type { E2ETarget } from "./runtime/target.ts";

const COMPLETION_NAME = "E2E autocomplete completion";
const STAGE_COMPLETION_NAME = "Stage E2E autocomplete completion";
const SUGGESTION_NAME = "Autocomplete suggestion";

export interface AutocompleteHarness {
  /** Stage the text the fake provider will answer with, and switch the preference on. */
  stage(text: string): Promise<void>;
  /** Wait until a suggestion is previewed on the canvas and Tab would accept it. */
  waitForSuggestion(): Promise<void>;
}

export function createAutocomplete(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): AutocompleteHarness {
  const requireWebAria = (): void => {
    // The staged provider is driven through DOM controls; its only domain is
    // web-only (`specs/editor/autocomplete`), so no native adapter exists yet.
    if (accessibilityAdapterKey(target, automationProfile) !== "web-aria") {
      throw new Error(
        `The E2E autocomplete provider is web-only; ${automationProfile.id} is not supported`,
      );
    }
  };
  return {
    async stage(text): Promise<void> {
      requireWebAria();
      const control = await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        COMPLETION_NAME,
      );
      await control.setValue(JSON.stringify({ text }));
      await input.clickControl(
        await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          STAGE_COMPLETION_NAME,
        ),
      );
    },
    async waitForSuggestion(): Promise<void> {
      requireWebAria();
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        SUGGESTION_NAME,
      );
    },
  };
}
