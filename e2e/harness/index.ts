import { createApp, type AppHarness } from "./core/app.js";
import { currentTarget, type E2ETarget } from "./core/target.js";
import { createEditor, type EditorHarness } from "./editor/editor.js";

export interface Harness {
  readonly app: AppHarness;
  readonly editor: EditorHarness;
  readonly target: Readonly<E2ETarget>;
}

export function createHarness(): Harness {
  const target = currentTarget();
  return Object.freeze({
    app: createApp(target),
    editor: createEditor(target),
    target,
  });
}
