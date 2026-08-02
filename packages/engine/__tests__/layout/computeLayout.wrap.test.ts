import { describe, it, expect } from 'vitest';
import {
  computeLayout,
  computeHugSize,
  type LayoutChildInput,
} from '../../src/layout/computeLayout';
import { resolveAutoLayout } from '../../src/layout/resolveAutoLayout';
import type { LayoutConfig, LayoutChildConfig } from '../../src/layout/types';
import type { TransformComponent } from '../../src/nodes/types';

function makeLayout(overrides: Partial<LayoutConfig> = {}): LayoutConfig {
  return {
    mode: 'horizontal',
    primaryAxisAlign: 'min',
    crossAxisAlign: 'min',
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    gap: 0,
    itemReverseZIndex: false,
    widthSizing: 'fixed',
    heightSizing: 'fixed',
    ...overrides,
  };
}

function child(
  id: string,
  width: number,
  height: number,
  config: Partial<LayoutChildConfig> = {},
): LayoutChildInput {
  return {
    id,
    transform: { x: 0, y: 0, width, height, rotation: 0 },
    layoutChild: {
      sizingAlongPrimary: 'fixed',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
      ...config,
    },
  };
}

const frame = (width: number, height: number): TransformComponent => ({
  x: 0,
  y: 0,
  width,
  height,
  rotation: 0,
});

describe('wrapping auto-layout', () => {
  it('keeps a single overflowing line when wrap is off', () => {
    const results = computeLayout(frame(100, 100), makeLayout(), [
      child('a', 60, 20),
      child('b', 60, 20),
    ]);
    expect(results.get('a')).toMatchObject({ x: 0, y: 0 });
    // Unchanged behaviour: the row overflows rather than breaking.
    expect(results.get('b')).toMatchObject({ x: 60, y: 0 });
  });

  it('breaks a row at the content-box edge', () => {
    const results = computeLayout(
      frame(100, 100),
      makeLayout({ wrap: true }),
      [child('a', 60, 20), child('b', 60, 20), child('c', 30, 20)],
    );
    expect(results.get('a')).toMatchObject({ x: 0, y: 0 });
    expect(results.get('b')).toMatchObject({ x: 0, y: 20 });
    // `c` fits beside `b` on the second line.
    expect(results.get('c')).toMatchObject({ x: 60, y: 20 });
  });

  it('gives a child wider than the line its own line', () => {
    const results = computeLayout(
      frame(100, 200),
      makeLayout({ wrap: true }),
      [child('a', 30, 20), child('huge', 500, 20), child('b', 30, 20)],
    );
    expect(results.get('a')!.y).toBe(0);
    expect(results.get('huge')!.y).toBe(20);
    expect(results.get('b')!.y).toBe(40);
  });

  it('separates lines by the gap and packs them from the cross start', () => {
    const results = computeLayout(
      frame(100, 300),
      makeLayout({ wrap: true, gap: 10 }),
      [child('a', 60, 20), child('b', 60, 20)],
    );
    expect(results.get('a')!.y).toBe(0);
    expect(results.get('b')!.y).toBe(30);
  });

  it('cross-aligns within the line, not the whole container', () => {
    // Line 1 is 40 tall (its tallest child), line 2 is 20 tall.
    const results = computeLayout(
      frame(100, 300),
      makeLayout({ wrap: true, crossAxisAlign: 'center' }),
      [
        child('tall', 60, 40),
        child('short', 30, 20),
        child('second', 60, 20),
      ],
    );
    expect(results.get('tall')!.y).toBe(0);
    // Centred inside its OWN 40-tall line, not the 300-tall frame.
    expect(results.get('short')!.y).toBe(10);
    expect(results.get('second')!.y).toBe(40);
  });

  it('honours alignSelf inside the line', () => {
    const results = computeLayout(
      frame(100, 300),
      makeLayout({ wrap: true }),
      [child('tall', 60, 40), child('pinned', 30, 20, { alignSelf: 'max' })],
    );
    expect(results.get('pinned')!.y).toBe(20);
  });

  it('distributes fill children within their own line', () => {
    const results = computeLayout(
      frame(100, 200),
      makeLayout({ wrap: true }),
      [
        child('fixed', 40, 20),
        child('grow', 30, 20, { sizingAlongPrimary: 'fill' }),
        child('next', 90, 20),
      ],
    );
    // `fixed` + `grow` share line 1; `grow` takes the line's remaining 60.
    expect(results.get('fixed')).toMatchObject({ x: 0, width: 40 });
    expect(results.get('grow')).toMatchObject({ x: 40, width: 60 });
    expect(results.get('next')!.y).toBe(20);
  });

  it('applies primary alignment per line', () => {
    const results = computeLayout(
      frame(100, 200),
      makeLayout({ wrap: true, primaryAxisAlign: 'max' }),
      [child('a', 60, 20), child('b', 40, 20)],
    );
    // Both fit on one line (60 + 40 = 100), pushed to the end.
    expect(results.get('a')!.x).toBe(0);
    expect(results.get('b')!.x).toBe(60);

    const two = computeLayout(
      frame(100, 200),
      makeLayout({ wrap: true, primaryAxisAlign: 'max' }),
      [child('a', 60, 20), child('b', 60, 20)],
    );
    // Each line is aligned to its own end.
    expect(two.get('a')!.x).toBe(40);
    expect(two.get('b')!.x).toBe(40);
  });

  it('wraps a vertical stack on the vertical axis', () => {
    const results = computeLayout(
      frame(300, 100),
      makeLayout({ mode: 'vertical', wrap: true }),
      [child('a', 20, 60), child('b', 20, 60)],
    );
    expect(results.get('a')).toMatchObject({ x: 0, y: 0 });
    expect(results.get('b')).toMatchObject({ x: 20, y: 0 });
  });
});

describe('wrapping hug size', () => {
  it('grows the cross axis to fit every line', () => {
    const children = [child('a', 60, 20), child('b', 60, 20)];
    const hug = computeHugSize(makeLayout({ wrap: true, gap: 10 }), children, 100);
    expect(hug.height).toBe(50); // 20 + 10 + 20
  });

  it('degenerates to one line when the primary extent is unconstrained', () => {
    // A hug-primary container has nothing to wrap against, so it stays one line.
    const children = [child('a', 60, 20), child('b', 60, 20)];
    const hug = computeHugSize(makeLayout({ wrap: true }), children);
    expect(hug.width).toBe(120);
    expect(hug.height).toBe(20);
  });

  it('resolves a fixed-width wrapping row to a hugged multi-line height', () => {
    const resolved = resolveAutoLayout(
      frame(100, 999),
      makeLayout({ wrap: true, widthSizing: 'fixed', heightSizing: 'hug' }),
      [child('a', 60, 20), child('b', 60, 20), child('c', 60, 20)],
    );
    expect(resolved.frameSize).toEqual({ width: 100, height: 60 });
    expect(resolved.children.get('c')!.y).toBe(40);
  });
});
