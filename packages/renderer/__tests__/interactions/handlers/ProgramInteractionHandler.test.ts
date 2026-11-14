import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BaseInputHandler,
  InteractionLayer,
} from '../../../src/interactions/InteractionLayer';
import { InteractionTaskScope } from '../../../src/interactions/InteractionTaskScope';
import {
  PROGRAM_INTERACTION_KEY,
  ProgramInteractionHandler,
} from '../../../src/interactions/handlers/ProgramInteractionHandler';

/** Stands in for the selection handler: records what reaches it. */
class EditorHandler extends BaseInputHandler {
  readonly name = 'selection';
  readonly priority = 10;
  downs = 0;
  moves = 0;
  private active = false;
  canHandle(): boolean {
    return true;
  }
  onPointerDown(): void {
    this.downs += 1;
    this.active = true;
  }
  onPointerMove(): void {
    this.moves += 1;
  }
  onPointerUp(): void {
    this.active = false;
  }
  isInteractionActive(): boolean {
    return this.active;
  }
}

const layers: InteractionLayer[] = [];
afterEach(() => {
  for (const layer of layers.splice(0)) layer.destroy();
  vi.restoreAllMocks();
});

function setup({ editable = true } = {}) {
  const keydown = new Set<(event: KeyboardEvent) => void>();
  const keyup = new Set<(event: KeyboardEvent) => void>();
  let hovered: unknown = { kind: 'node', nodeId: 'a' };
  const setHovered = vi.fn((target: unknown) => {
    hovered = target;
  });
  const graph = {};
  const state = {
    getActivePageId: () => 'page',
    isEditable: () => editable,
    getGraph: () => graph,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getEditingPathId: () => null,
    getSelection: () => ({ targets: new Map(), hoveredTarget: hovered }),
    setHovered,
    subscribe: () => () => {},
  };
  const cursor = { setTemporary: vi.fn(), resetTemporary: vi.fn() };
  const canvas = document.createElement('canvas');
  const layer = new InteractionLayer();
  layers.push(layer);
  const editor = new EditorHandler();
  layer.register(new ProgramInteractionHandler());
  layer.register(editor);
  layer.initAll({
    canvas,
    state,
    presence: { getLocalPresence: () => null },
    interactionTasks: new InteractionTaskScope(),
    requestRender: () => {},
    keyboard: {
      onKeydown: (cb: (event: KeyboardEvent) => void) => {
        keydown.add(cb);
        return () => keydown.delete(cb);
      },
      onKeyup: (cb: (event: KeyboardEvent) => void) => {
        keyup.add(cb);
        return () => keyup.delete(cb);
      },
    },
    getPlugin: (name: string) =>
      name === 'cursorManager' ? cursor : undefined,
  } as never);

  const key = (type: 'down' | 'up', init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent(`key${type}`, {
      key: PROGRAM_INTERACTION_KEY,
      cancelable: true,
      ...init,
    });
    for (const cb of [...(type === 'down' ? keydown : keyup)]) cb(event);
    return event;
  };
  const route = (type: string, buttons = 0) =>
    layer.route(
      new PointerEvent(type, { pointerId: 1, button: 0, buttons }),
      canvas,
    );
  const click = () => {
    route('pointerdown', 1);
    route('pointermove', 1);
    route('pointerup');
  };
  return { editor, key, route, click, setHovered, cursor };
}

describe('ProgramInteractionHandler', () => {
  it('keeps presses, drags and hovers from the editor while Q is held', () => {
    const { editor, key, route, click, setHovered, cursor } = setup();
    const down = key('down');
    expect(down.defaultPrevented).toBe(true);
    expect(setHovered).toHaveBeenCalledWith(null);
    expect(cursor.setTemporary).toHaveBeenCalledWith('default');

    click();
    route('pointermove');
    expect(editor.downs).toBe(0);
    expect(editor.moves).toBe(0);

    key('up');
    expect(cursor.resetTemporary).toHaveBeenCalled();
    click();
    expect(editor.downs).toBe(1);
  });

  it('holds a press it started until release, even if Q goes up first', () => {
    const { editor, key, route } = setup();
    key('down');
    route('pointerdown', 1);
    key('up');
    route('pointermove', 1);
    route('pointerup');
    expect(editor.downs).toBe(0);
    expect(editor.moves).toBe(0);
  });

  it('works on a document the reader can only view', () => {
    const { editor, key, click } = setup({ editable: false });
    key('down');
    click();
    expect(editor.downs).toBe(0);
  });

  it('ignores Q with a modifier and lets go when the window loses focus', () => {
    const { editor, key, click } = setup();
    key('down', { metaKey: true });
    click();
    expect(editor.downs).toBe(1);

    key('down');
    window.dispatchEvent(new Event('blur'));
    click();
    expect(editor.downs).toBe(2);
  });
});
