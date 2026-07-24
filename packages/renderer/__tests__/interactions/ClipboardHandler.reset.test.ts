import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClipboardHandler } from '../../src/interactions/handlers/ClipboardHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';

describe('ClipboardHandler reset boundary', () => {
  const handlers: ClipboardHandler[] = [];

  afterEach(() => {
    for (const handler of handlers.splice(0)) handler.destroy();
  });

  it('tracks delayed paste detection and refuses to commit after its generation is reset', async () => {
    const interactionTasks = new InteractionTaskScope();
    const commit = vi.fn(async () => undefined);
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks,
      state: {
        getSelection: () => ({ selectedIds: new Set<string>() }),
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        commit,
      },
    } as any);

    let provideText!: (text: string) => void;
    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'string',
            type: 'text/plain',
            getAsString(callback: (text: string) => void) {
              provideText = callback;
            },
          },
        ],
      },
    });

    window.dispatchEvent(event);
    let drained = false;
    const reset = interactionTasks.beginReset().then(() => {
      drained = true;
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(drained).toBe(false);

    provideText(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" /></svg>',
    );
    await reset;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(commit).not.toHaveBeenCalled();
  });
});
