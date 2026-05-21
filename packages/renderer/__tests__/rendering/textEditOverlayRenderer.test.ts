/**
 * Activation-gate tests for `TextEditOverlayRenderer`.
 *
 * The renderer is mostly a scaffold for upcoming caret + selection drawing
 * (filled in by follow-up tasks). The only behavior worth pinning down here
 * is the activation logic: the overlay must be visible exactly when the
 * editing state points at a text-editable node.
 *
 * We mock `pixi.js` so the test runs under node without a real renderer,
 * matching the convention from `InstanceRenderer.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    children: Container[] = [];
    visible = true;
    interactive = false;
    addChild(child: Container): void {
      this.children.push(child);
    }
    destroy(_opts?: { children?: boolean }): void {
      this.children.length = 0;
    }
  }
  class Graphics extends Container {
    alpha = 1;
  }
  return { Container, Graphics };
});

import { Container } from 'pixi.js';
import { createNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { TextEditOverlayRenderer } from '../../src/rendering/TextEditOverlayRenderer';
import type { EngineContext } from '../../src/core/EnginePlugin';
import type { DirtyFlags, EditingState } from '../../src/types';

function makeDirty(overrides: Partial<DirtyFlags> = {}): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set<string>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
    ...overrides,
  };
}

function makeContext(opts: {
  editing: EditingState;
  nodes: Map<string, BaseNode>;
}): EngineContext {
  const uiLayer = new Container();
  return {
    layers: { background: new Container(), content: new Container(), ui: uiLayer },
    state: {
      getEditingState: () => opts.editing,
      getGraph: () => ({ getNode: (id: string) => opts.nodes.get(id) }),
    },
    requestRender: () => {},
  } as unknown as EngineContext;
}

describe('TextEditOverlayRenderer', () => {
  it('hides overlay when nothing is being edited', () => {
    const renderer = new TextEditOverlayRenderer();
    const ctx = makeContext({
      editing: { nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null },
      nodes: new Map(),
    });
    renderer.init(ctx);
    renderer.update(makeDirty({ editing: true }));

    const overlay = ctx.layers.ui.children[0] as { visible: boolean };
    expect(overlay.visible).toBe(false);
  });

  it('shows overlay when editing a text-editable node', () => {
    const renderer = new TextEditOverlayRenderer();
    const textNode = createNode('text');
    const ctx = makeContext({
      editing: { nodeId: textNode.id, cursorPos: 0, selectionStart: null, selectionEnd: null },
      nodes: new Map([[textNode.id, textNode]]),
    });
    renderer.init(ctx);
    renderer.update(makeDirty({ editing: true }));

    const overlay = ctx.layers.ui.children[0] as { visible: boolean };
    expect(overlay.visible).toBe(true);
  });

  it('hides overlay when editing state points at a non-text node', () => {
    const renderer = new TextEditOverlayRenderer();
    const rectNode = createNode('rect');
    const ctx = makeContext({
      editing: { nodeId: rectNode.id, cursorPos: 0, selectionStart: null, selectionEnd: null },
      nodes: new Map([[rectNode.id, rectNode]]),
    });
    renderer.init(ctx);
    renderer.update(makeDirty({ editing: true }));

    const overlay = ctx.layers.ui.children[0] as { visible: boolean };
    expect(overlay.visible).toBe(false);
  });

  it('shouldUpdate reacts to editing, node, and viewport changes only', () => {
    const renderer = new TextEditOverlayRenderer();
    expect(renderer.shouldUpdate(makeDirty({ editing: true }))).toBe(true);
    expect(renderer.shouldUpdate(makeDirty({ nodes: new Set(['n1']) }))).toBe(true);
    expect(renderer.shouldUpdate(makeDirty({ viewport: true }))).toBe(true);
    expect(renderer.shouldUpdate(makeDirty({ selection: true, background: true, cursor: true }))).toBe(false);
  });
});
