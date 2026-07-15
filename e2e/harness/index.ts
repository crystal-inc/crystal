import { createApp, type AppHarness } from "./core/app.js";
import { currentTarget, type E2ETarget } from "./core/target.js";
import { createInput } from "./core/input.js";
import { createEditor, type EditorHarness } from "./editor/editor.js";

export interface Harness {
  readonly app: AppHarness;
  readonly editor: EditorHarness;
  readonly target: Readonly<E2ETarget>;
}

export function createHarness(): Harness {
  const target = currentTarget();
  const input = createInput(target);
  return Object.freeze({
    app: createApp(target, input),
    editor: createEditor(target, input),
    target,
  });
}
