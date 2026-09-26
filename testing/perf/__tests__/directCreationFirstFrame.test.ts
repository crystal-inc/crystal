/**
 * Direct creation shows its node on the frame that answers the drag.
 *
 * The threshold-crossing move inserts the node through an async workspace
 * action and publishes the preview and selection from its callback. That must
 * settle inside the input's microtask checkpoint, so the node upsert, the
 * geometry preview and the selection chrome reach the host together on the
 * very next frame — for the first creation in a document and for later ones.
 *
 * Browser order per input is event task → microtask checkpoint → rAF. A
 * `setTimeout(0)` queued right after dispatch drains exactly the microtasks the
 * dispatch produced; work deferred to a later task misses the frame, which is
 * the regression this test catches.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { bootEditor, type BootedEditor } from '../src/boot/bootEditor';

let booted: BootedEditor | null = null;
afterEach(async () => {
  await booted?.destroy();
  booted = null;
});

function dispatchPointer(
  canvas: HTMLCanvasElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
  buttons: number,
): void {
  const Ctor =
    (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ??
    window.MouseEvent;
  const event = new Ctor(type, {
    clientX: x,
    clientY: y,
    button: 0,
    buttons,
    bubbles: true,
    cancelable: true,
  });
  for (const [key, value] of [
    ['pointerId', 1],
    ['isPrimary', true],
    ['pointerType', 'mouse'],
  ] as const) {
    Object.defineProperty(event, key, { value, configurable: true });
  }
  canvas.dispatchEvent(event);
}

interface FrameWork {
  deltaRecords: number;
  modifierPushes: number;
  chromeBytes: number;
}

/** Dispatch one input, let its microtasks settle, then run exactly one frame. */
async function inputThenFrame(
  editor: BootedEditor,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
  buttons: number,
): Promise<FrameWork> {
  editor.resetCounters();
  dispatchPointer(editor.canvas, type, x, y, buttons);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  editor.flushFrames(1);
  const { deltaRecords, modifierPushes, chromeBytes } = editor.counts;
  return { deltaRecords, modifierPushes, chromeBytes };
}

async function createByDrag(editor: BootedEditor, origin: number) {
  const press = await inputThenFrame(editor, 'pointerdown', origin, origin, 1);
  const threshold = await inputThenFrame(
    editor,
    'pointermove',
    origin + 40,
    origin + 30,
    1,
  );
  await inputThenFrame(editor, 'pointermove', origin + 80, origin + 60, 1);
  await inputThenFrame(editor, 'pointerup', origin + 80, origin + 60, 0);
  editor.flushFrames(2);
  return { press, threshold };
}

describe('direct creation first frame', () => {
  for (const [tool, subTool] of [
    ['shapes', 'rect'],
    ['frame', undefined],
  ] as const) {
    it(`${tool}${subTool ? `/${subTool}` : ''}: node, preview and selection share the threshold frame, first and later`, async () => {
      booted = await bootEditor({
        workspaceId: `direct-creation-${tool}`,
        width: 1200,
        height: 800,
        dpr: 1,
      });
      booted.flushFrames(5);

      for (const origin of [200, 500]) {
        booted.setTool(tool, subTool);
        booted.flushFrames(2);
        const { press, threshold } = await createByDrag(booted, origin);

        expect(press.deltaRecords).toBe(0);
        expect(press.modifierPushes).toBe(0);
        expect(threshold.deltaRecords).toBeGreaterThan(0);
        expect(threshold.modifierPushes).toBeGreaterThan(0);
        expect(threshold.chromeBytes).toBeGreaterThan(0);
      }
    });
  }
});
