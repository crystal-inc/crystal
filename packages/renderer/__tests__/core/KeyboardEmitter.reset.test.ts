import { describe, expect, it, vi } from 'vitest';
import { KeyboardEmitter } from '../../src/core/KeyboardEmitter';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { InteractionLayer } from '../../src/interactions/InteractionLayer';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { NavigationHandler } from '../../src/interactions/handlers/NavigationHandler';
import { makeCanvas, makeHarness } from '../interactions/_selectionHarness';

describe('KeyboardEmitter reset gate', () => {
  it('blocks new input during reset but releases a key accepted before it', () => {
    let enabled = true;
    const emitter = new KeyboardEmitter(() => enabled);
    const keydown = vi.fn();
    const keyup = vi.fn();
    emitter.onKeydown(keydown);
    emitter.onKeyup(keyup);
    emitter.start();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    enabled = false;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Backspace' }));

    expect(keydown).toHaveBeenCalledTimes(1);
    expect(keyup).toHaveBeenCalledTimes(1);
    // Releases cannot introduce work for a key this owner never accepted.
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape' }));
    expect(keyup).toHaveBeenCalledTimes(1);
    emitter.destroy();
  });
  it.each([false, true])(
    'releases Space through a real reset with an active pan = %s',
    async (panning) => {
      const graph = createStandaloneSceneGraph();
      const { ctx } = makeHarness(graph);
      const canvas = makeCanvas();
      const tasks = new InteractionTaskScope();
      const keyboard = new KeyboardEmitter(() => tasks.canStart());
      const navigation = new NavigationHandler();
      const layer = new InteractionLayer();
      layer.register(navigation);
      layer.initAll({ ...ctx, canvas, interactionTasks: tasks, keyboard });
      keyboard.start();
      let finish!: () => void;
      tasks.track(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
      try {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: ' ', code: 'Space' }),
        );
        if (panning)
          layer.route(
            new PointerEvent('pointerdown', { button: 0, pointerId: 1 }),
            canvas,
          );
        const reset = layer.beginReset();
        window.dispatchEvent(
          new KeyboardEvent('keyup', { key: ' ', code: 'Space' }),
        );
        finish();
        await reset;
        layer.endReset();
        expect(
          navigation.canHandle(
            new PointerEvent('pointerdown', { button: 0 }),
            canvas,
          ),
        ).toBe(false);
      } finally {
        finish();
        layer.destroy();
        keyboard.destroy();
        graph.destroy();
      }
    },
  );

  it('matches a held physical key even when modifiers change its release value', () => {
    let enabled = true;
    const emitter = new KeyboardEmitter(() => enabled);
    const keyup = vi.fn();
    emitter.onKeyup(keyup);
    emitter.start();
    try {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'A',
          code: 'KeyA',
          shiftKey: true,
        }),
      );
      enabled = false;
      window.dispatchEvent(
        new KeyboardEvent('keyup', { key: 'a', code: 'KeyA' }),
      );
      expect(keyup).toHaveBeenCalledTimes(1);
      window.dispatchEvent(
        new KeyboardEvent('keyup', { key: 'a', code: 'KeyA' }),
      );
      expect(keyup).toHaveBeenCalledTimes(1);
    } finally {
      emitter.destroy();
    }
  });

  it('yields window keydown to each editable surface and still releases held keys', () => {
    const emitter = new KeyboardEmitter();
    const keydown = vi.fn();
    const keyup = vi.fn();
    emitter.onKeydown(keydown);
    emitter.onKeyup(keyup);
    emitter.start();
    try {
      for (const kind of [
        'input',
        'textarea',
        'select',
        'contenteditable',
      ] as const) {
        const input = document.createElement(
          kind === 'contenteditable' ? 'div' : kind,
        );
        if (kind === 'contenteditable') {
          input.setAttribute('contenteditable', 'true');
          input.tabIndex = 0;
        }
        document.body.append(input);
        try {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
          input.focus();
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
          window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' }));
          expect(keydown, kind).toHaveBeenCalledTimes(1);
          expect(keyup, kind).toHaveBeenCalledTimes(1);
          input.blur();
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
          expect(keydown, kind).toHaveBeenCalledTimes(2);
          window.dispatchEvent(new KeyboardEvent('keyup', { key: 't' }));
          keydown.mockClear();
          keyup.mockClear();
        } finally {
          input.remove();
        }
      }
    } finally {
      emitter.destroy();
    }
  });
});
