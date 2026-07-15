import type { InputBinding, PointerStep } from "./inputBinding.js";

export function createNativeInputBinding(
  driver: WebdriverIO.Browser,
): InputBinding {
  return Object.freeze({
    async perform(steps: readonly PointerStep[]): Promise<void> {
      const action = driver.action("pointer", {
        parameters: { pointerType: "mouse" },
      });

      for (const step of steps) {
        switch (step.type) {
          case "pointerMove":
            action.move({
              origin: step.origin,
              x: step.x,
              y: step.y,
              duration: step.duration,
            });
            break;
          case "pointerDown":
            action.down({ button: step.button });
            break;
          case "pointerUp":
            action.up({ button: step.button });
            break;
        }
      }

      await action.perform();
    },
  });
}
