import { waitForUniqueByAccessibleName } from "../core/accessibility/element.ts";
import type { PointerInput } from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";

export interface CreationViewportPrecondition {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface PendingClipboardPrecondition {
  readonly kind: "plain-text";
  readonly text: string;
}

export interface CreationSetup {
  setViewport(precondition: CreationViewportPrecondition): Promise<void>;
  setPendingClipboard(
    precondition: PendingClipboardPrecondition | null,
  ): Promise<void>;
}

async function setAccessibleValue(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  value: string,
): Promise<void> {
  const control = await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    name,
  );
  await control.setValue(value);
}

export function createCreationSetup(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
): CreationSetup {
  return {
    async setViewport({
      x,
      y,
      scale,
    }: CreationViewportPrecondition): Promise<void> {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(scale) ||
        scale <= 0
      ) {
        throw new Error(
          "E2E creation viewport requires finite x/y and a finite positive scale",
        );
      }
      await setAccessibleValue(
        target,
        automationProfile,
        "E2E viewport x",
        String(x),
      );
      await setAccessibleValue(
        target,
        automationProfile,
        "E2E viewport y",
        String(y),
      );
      await setAccessibleValue(
        target,
        automationProfile,
        "E2E viewport scale",
        String(scale),
      );
      await input.clickControl(
        await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          "Apply E2E viewport",
        ),
      );
    },
    async setPendingClipboard(
      precondition: PendingClipboardPrecondition | null,
    ): Promise<void> {
      if (precondition === null) {
        await input.clickControl(
          await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            "Clear E2E pending clipboard precondition",
          ),
        );
        return;
      }
      if (precondition.kind !== "plain-text") {
        throw new Error(
          `Unsupported E2E pending clipboard precondition kind ${JSON.stringify(precondition.kind)}`,
        );
      }
      await setAccessibleValue(
        target,
        automationProfile,
        "E2E pending clipboard text",
        precondition.text,
      );
      await input.clickControl(
        await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          "Apply E2E pending clipboard precondition",
        ),
      );
    },
  };
}
