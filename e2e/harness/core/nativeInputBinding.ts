import type {
  InputBinding,
  InputSource,
  PointerInputSource,
} from "./inputBinding.js";

function coordinateClick(
  source: InputSource,
): Readonly<{ x: number; y: number }> | undefined {
  if (source.type !== "pointer" || source.actions.length !== 3) {
    return undefined;
  }

  const [move, down, up] = source.actions;
  if (
    move?.type !== "pointerMove" ||
    move.origin !== "viewport" ||
    down?.type !== "pointerDown" ||
    down.button !== 0 ||
    up?.type !== "pointerUp" ||
    up.button !== 0
  ) {
    return undefined;
  }

  return Object.freeze({ x: move.x, y: move.y });
}

export function createNativeInputBinding(
  driver: WebdriverIO.Browser,
): InputBinding {
  return Object.freeze({
    async performControlClick(
      _source: PointerInputSource,
      elementId: string,
    ): Promise<void> {
      await driver.execute("macos: click", { elementId });
    },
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

      if (source.type === "wheel") {
        const action = driver.action("wheel");
        for (const step of source.actions) {
          action.scroll({
            x: step.x,
            y: step.y,
            deltaX: step.deltaX,
            deltaY: step.deltaY,
            duration: Math.max(2, step.duration),
          });
        }
        await action.perform();
        return;
      }

      const clickPoint = coordinateClick(source);
      if (clickPoint !== undefined) {
        await driver.execute("macos: click", clickPoint);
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
          case "pause":
            action.pause(step.duration);
            break;
        }
      }

      await action.perform();
    },
  });
}
