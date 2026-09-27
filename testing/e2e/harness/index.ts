import type { ExecutionContext } from "../config/executionProfile.ts";
import { createApp, type AppHarness } from "./core/lifecycle/app.ts";
import { currentExecution } from "./core/runtime/execution.ts";
import { currentTarget, type E2ETarget } from "./core/runtime/target.ts";
import {
  currentAutomationProfile,
  type AutomationProfile,
} from "./core/runtime/automationProfile.ts";
import { createInput, type Input } from "./core/input/input.ts";
import { createEditor, type EditorHarness } from "./editor/editor.ts";
import {
  createClipboard,
  type ClipboardHarness,
} from "./core/clipboard.ts";
import {
  createAutocomplete,
  type AutocompleteHarness,
} from "./core/autocomplete.ts";

export { createCandidateRenderHarness } from './candidate-render/candidateRender.ts';

export interface Harness {
  readonly app: AppHarness;
  readonly editor: EditorHarness;
  readonly clipboard: ClipboardHarness;
  readonly autocomplete: AutocompleteHarness;
  readonly input: Input;
  readonly target: Readonly<E2ETarget>;
  readonly automationProfile: Readonly<AutomationProfile>;
  readonly execution: ExecutionContext;
}

export function createHarness(): Harness {
  const target = currentTarget();
  const automationProfile = currentAutomationProfile();
  const execution = currentExecution();
  if (execution.profile.targetId !== target.id) {
    throw new Error(
      `E2E execution profile ${JSON.stringify(execution.profile.key)} belongs to ${JSON.stringify(execution.profile.targetId)}, not active target ${JSON.stringify(target.id)}`,
    );
  }
  if (execution.profile.automationProfileId !== automationProfile.id) {
    throw new Error(
      `E2E execution profile ${JSON.stringify(execution.profile.key)} belongs to automation profile ${JSON.stringify(execution.profile.automationProfileId)}, not active profile ${JSON.stringify(automationProfile.id)}`,
    );
  }
  const input = createInput(target, automationProfile);
  return Object.freeze({
    app: createApp(target, automationProfile, input),
    editor: createEditor(target, automationProfile, input, execution),
    clipboard: createClipboard(target, automationProfile, input),
    autocomplete: createAutocomplete(target, automationProfile, input),
    input,
    target,
    automationProfile,
    execution,
  });
}
