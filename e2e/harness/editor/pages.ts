import {
  findAllByAccessibleName,
  waitForUniqueByAccessibleName,
} from "../core/accessibility/element.ts";
import type { PointerInput } from "../core/input/input.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import { accessibilityAdapterKey } from "../core/runtime/adapters.ts";

export function createPageActions(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
): { selectPage(name: string): Promise<void> } {
  return {
    async selectPage(name: string): Promise<void> {
      if (name.trim().length === 0) {
        throw new Error("Page accessible name cannot be empty");
      }
      const pages = await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        "Pages",
      );
      const matches = await findAllByAccessibleName(
        target,
        automationProfile,
        name,
        pages,
      );
      const actionable =
        accessibilityAdapterKey(target, automationProfile) === "web-aria"
          ? (
              await Promise.all(
                matches.map(async (match) => ({
                  match,
                  tagName: await match.getTagName(),
                })),
              )
            )
              .filter(({ tagName }) => tagName.toLowerCase() === "button")
              .map(({ match }) => match)
          : matches;
      if (actionable.length !== 1 || actionable[0] === undefined) {
        throw new Error(
          `Expected one actionable page ${JSON.stringify(name)}, found ${actionable.length}`,
        );
      }
      const page = actionable[0];
      await input.clickControl(page);
    },
  };
}
