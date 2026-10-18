import { browser } from "@wdio/globals";
import { NATIVE_PAGE_RUNTIME_SCRIPT } from "../../services/nativeRuntime/pageRuntime.ts";
import {
  parseSceneNodeSizeResult,
  type SceneNodeSize,
} from "../../services/nativeRuntime/sceneNodeSize.ts";
import { requireNativeRuntimeCommand } from "../../services/nativeRuntime/runtimeCommands.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from "../core/wait.ts";
import { accessibleElementBounds } from "../core/accessibility/element.ts";
import { type PointerInput, type Rect } from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import { resolveCanvasNode } from "./canvas.ts";
import {
  createPointerTarget,
  type PointerTargetActions,
} from "./pointerTarget.ts";

export interface EditorNode extends PointerTargetActions {
  bounds(): Promise<Rect>;
  /** Public local width/height, unaffected by rotation, zoom or screen coordinates. */
  localSize(): Promise<SceneNodeSize>;
}

async function nodeBounds(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<Rect> {
  const element = await resolveCanvasNode(target, automationProfile, name);
  return accessibleElementBounds(target, automationProfile, element);
}

export async function createEditorNode(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  name: string,
): Promise<EditorNode> {
  if (name.trim().length === 0) {
    throw new Error("Canvas accessible name cannot be empty");
  }
  await resolveCanvasNode(target, automationProfile, name);
  const bounds = () => nodeBounds(target, automationProfile, name);

  return Object.freeze({
    bounds,
    localSize: () =>
      waitUntilValue(
        async () => {
          const request = { nodeName: name };
          let value: unknown;
          if (
            automationProfile.id === "web-chromium" ||
            automationProfile.id === "macos-embedded"
          ) {
            value = await browser.execute(
              NATIVE_PAGE_RUNTIME_SCRIPT,
              "scene-node-local-size",
              request,
            );
          } else if (automationProfile.id === "macos-mac2") {
            requireNativeRuntimeCommand(browser, "crystalSceneNodeLocalSize");
            value = await browser.crystalSceneNodeLocalSize(request);
          } else {
            throw new Error(
              `Scene node local size transport is unavailable for ${automationProfile.id}`,
            );
          }
          const result = parseSceneNodeSizeResult(value);
          if (result.nodeName !== name)
            throw new Error("Scene node size changed node identity");
          return result.size === null
            ? retryableObservation(
                new Error(
                  `Canvas scene node ${JSON.stringify(name)} is not materialized`,
                ),
              )
            : observedValue(result.size);
        },
        () => true,
        {
          description: `local size of Canvas scene node ${JSON.stringify(name)}`,
        },
      ),
    ...createPointerTarget(bounds, input),
  });
}
