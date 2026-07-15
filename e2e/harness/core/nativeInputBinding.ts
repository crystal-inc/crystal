import type { InputBinding, InputSource } from "./inputBinding.js";

export function createNativeInputBinding(
  driver: WebdriverIO.Browser,
): InputBinding {
  return Object.freeze({
    async perform(source: InputSource): Promise<void> {
      if (source.type === "key") {
        const action = driver.action("key");
        for (const step of source.actions) {
          if (step.type === "keyDown") action.down(step.value);
          else action.up(step.value);
        }
        await action.perform();
        return;
      }

      const action = driver.action(source.type, {
        parameters: source.parameters,
      });

      for (const step of source.actions) {
        switch (step.type) {
          case "pointerMove":
            action.move({
              origin: step.origin,
              x: step.x,
              y: step.y,
              duration: Math.max(2, step.duration),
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
