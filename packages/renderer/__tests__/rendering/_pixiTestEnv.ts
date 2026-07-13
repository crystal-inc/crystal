/**
 * Minimal Pixi-aware test fixture for SelectionRenderer.
 *
 * Underscore-prefixed so Vitest's `__tests__/**\/*.test.ts` glob ignores this
 * support module — matches the convention from
 * `__tests__/rendering/invariants/_rendererArbitraries.ts`.
 *
 * The fakes here only model the surface SelectionRenderer touches:
 *   - Container: addChild / removeChild / removeChildren / destroy
 *   - Graphics: clear / rect / moveTo / lineTo / closePath / stroke / fill
 *
 * Each fake Graphics records every `rect()` call into a flat `rects` array
 * so a test can assert "exactly one combined-bbox rect" without parsing
 * PixiJS's internal command stream.
 */
import { vi } from 'vitest';

export interface FakeRectCall {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FakeGraphics {
  rects: FakeRectCall[];
  clear: () => FakeGraphics;
  rect: (x: number, y: number, w: number, h: number) => FakeGraphics;
  roundRect: (x: number, y: number, w: number, h: number, r: number) => FakeGraphics;
  circle: (x: number, y: number, r: number) => FakeGraphics;
  moveTo: (x: number, y: number) => FakeGraphics;
  lineTo: (x: number, y: number) => FakeGraphics;
  closePath: () => FakeGraphics;
  stroke: () => FakeGraphics;
  fill: () => FakeGraphics;
  destroy: () => void;
}

export interface FakeContainer {
  children: unknown[];
  parent: FakeContainer | null;
  interactive: boolean;
  cursor: string;
  visible: boolean;
  addChild: (child: unknown) => unknown;
  removeChild: (child: unknown) => void;
  removeChildren: () => void;
  destroy: (opts?: { children?: boolean }) => void;
}

export function makeFakeGraphics(): FakeGraphics {
  const g: FakeGraphics = {
    rects: [],
    clear: vi.fn(() => {
      g.rects.length = 0;
      return g;
    }),
    rect: vi.fn((x: number, y: number, w: number, h: number) => {
      g.rects.push({ x, y, w, h });
      return g;
    }),
    roundRect: vi.fn(() => g),
    circle: vi.fn(() => g),
    moveTo: vi.fn(() => g),
    lineTo: vi.fn(() => g),
    closePath: vi.fn(() => g),
    stroke: vi.fn(() => g),
    fill: vi.fn(() => g),
    destroy: vi.fn(),
  };
  return g;
}

export function makeFakeContainer(): FakeContainer {
  const c: FakeContainer = {
    children: [],
    parent: null,
    interactive: false,
    cursor: 'default',
    visible: true,
    addChild: vi.fn((child: unknown) => {
      c.children.push(child);
      return child;
    }),
    removeChild: vi.fn((child: unknown) => {
      const i = c.children.indexOf(child);
      if (i >= 0) c.children.splice(i, 1);
    }),
    removeChildren: vi.fn(() => {
      c.children.length = 0;
    }),
    destroy: vi.fn(),
  };
  return c;
}

/**
 * Stub module shape for `vi.mock('pixi.js', ...)`. Returns class-like
 * constructors so `new Container()` and `new Graphics()` work in renderer
 * code under test.
 *
 * Also stubs `Text` and `TextStyle` because `SizeLabel` (used by
 * SelectionRenderer) constructs both at init.
 */
export function pixiStub(): Record<string, unknown> {
  return {
    Container: function () {
      return makeFakeContainer();
    } as unknown as new () => unknown,
    Graphics: function () {
      return makeFakeGraphics();
    } as unknown as new () => unknown,
    Text: function () {
      return {
        text: '',
        visible: false,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        destroy: vi.fn(),
      };
    } as unknown as new () => unknown,
    TextStyle: function (opts: unknown) {
      return opts as object;
    } as unknown as new (opts: unknown) => unknown,
  };
}
