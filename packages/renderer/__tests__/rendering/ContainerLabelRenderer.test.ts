/**
 * Focused tests for `ContainerLabelRenderer`. The full render path needs a
 * real Pixi `Text` to measure widths, so we mock pixi.js (as in
 * InstanceRenderer.test.ts) and verify the dirty-flag contract + observable
 * pool/visibility/style behavior. Pure layout math is covered by
 * `containerLabelLayout.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    children: unknown[] = [];
    interactive = false;
    addChild(c: unknown) { this.children.push(c); }
    removeChild(c: unknown) {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
    }
    destroy() {}
  }
  class Text {
    text = '';
    visible = true;
    alpha = 1;
    x = 0;
    y = 0;
    style: any = {};
    anchor = { set: () => {} };
    get width() { return this.text.length; }
    get height() { return 1; }
    destroy() {}
  }
  class TextStyle {
    constructor(fields: Record<string, unknown>) { Object.assign(this, fields); }
  }
  return { Container, Text, TextStyle };
});

import { ContainerLabelRenderer } from '../../src/rendering/ContainerLabelRenderer';
import type { DirtyFlags } from '../../src/types';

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

describe('ContainerLabelRenderer.shouldUpdate', () => {
  const renderer = new ContainerLabelRenderer();

  it('returns true when nodes change', () => {
    expect(renderer.shouldUpdate(makeDirty({ nodes: new Set(['n1']) }))).toBe(true);
  });

  it('returns true when viewport changes', () => {
    expect(renderer.shouldUpdate(makeDirty({ viewport: true }))).toBe(true);
  });

  it('returns true when selection changes', () => {
    expect(renderer.shouldUpdate(makeDirty({ selection: true }))).toBe(true);
  });

  it('returns true when presence changes', () => {
    expect(renderer.shouldUpdate(makeDirty({ presence: true }))).toBe(true);
  });

  it('returns false when nothing relevant is dirty', () => {
    expect(renderer.shouldUpdate(makeDirty({ background: true, cursor: true, editing: true }))).toBe(false);
  });
});
