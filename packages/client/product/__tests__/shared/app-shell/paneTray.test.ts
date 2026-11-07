import { describe, expect, it } from 'vitest';
import {
  PANE_TRAY_FILL,
  paneTraySurfaceLayers,
} from '@/shared/app-shell/components/work-surface-frame/paneTray';

/** Split a CSS layer list on its top-level commas only. */
const layers = (value: unknown) => {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of String(value)) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      out.push(current.trim());
      current = '';
    } else current += char;
  }
  out.push(current.trim());
  return out;
};

const GEOMETRY = {
  width: 1018,
  height: 700,
  holes: [
    { left: 6, top: 6, width: 600, height: 688 },
    { left: 612, top: 6, width: 400, height: 688 },
  ],
  radius: 6,
};

describe('pane tray surface, split', () => {
  const style = paneTraySurfaceLayers(GEOMETRY);
  const images = layers(style.backgroundImage);
  const positions = layers(style.backgroundPosition);
  const sizes = layers(style.backgroundSize);
  const layer = (index: number) => ({
    image: images[index],
    position: positions[index],
    size: sizes[index],
  });
  const solid = `linear-gradient(${PANE_TRAY_FILL}, ${PANE_TRAY_FILL})`;
  const corner = (centre: string) =>
    `radial-gradient(circle at ${centre}, transparent 6px, ${PANE_TRAY_FILL} 6px)`;

  it('is eight corner fills and five margin bands, never repeated', () => {
    expect(images).toHaveLength(13);
    expect(positions).toHaveLength(13);
    expect(sizes).toHaveLength(13);
    expect(style.backgroundRepeat).toBe('no-repeat');
  });

  it("rounds every corner of both panes, each centred on the pane's own interior", () => {
    expect([0, 1, 2, 3].map(layer)).toEqual([
      { image: corner('bottom right'), position: '6px 6px', size: '6px 6px' },
      { image: corner('bottom left'), position: '600px 6px', size: '6px 6px' },
      { image: corner('top right'), position: '6px 688px', size: '6px 6px' },
      { image: corner('top left'), position: '600px 688px', size: '6px 6px' },
    ]);
    expect([4, 5, 6, 7].map(layer)).toEqual([
      { image: corner('bottom right'), position: '612px 6px', size: '6px 6px' },
      { image: corner('bottom left'), position: '1006px 6px', size: '6px 6px' },
      { image: corner('top right'), position: '612px 688px', size: '6px 6px' },
      { image: corner('top left'), position: '1006px 688px', size: '6px 6px' },
    ]);
  });

  it('paints the margin above, below, left, between and right of the panes, and nothing inside them', () => {
    expect([8, 9, 10, 11, 12].map(layer)).toEqual([
      { image: solid, position: '0 0', size: '100% 6px' },
      { image: solid, position: '0 694px', size: '100% 6px' },
      { image: solid, position: '0px 0', size: '6px 100%' },
      { image: solid, position: '606px 0', size: '6px 100%' },
      { image: solid, position: '1012px 0', size: '6px 100%' },
    ]);
  });
});

describe('pane tray surface, Main on the right', () => {
  // A mirrored split lists Main's pane first though it sits on the right; the
  // tray must still cut both holes, not paint over the left pane.
  it('paints the same margins whichever order the panes arrive in', () => {
    const mirrored = paneTraySurfaceLayers({
      ...GEOMETRY,
      holes: [...GEOMETRY.holes].reverse(),
    });
    const ordered = paneTraySurfaceLayers(GEOMETRY);
    expect(layers(mirrored.backgroundPosition)).toEqual(
      layers(ordered.backgroundPosition),
    );
    expect(layers(mirrored.backgroundSize)).toEqual(
      layers(ordered.backgroundSize),
    );
  });
});

describe('pane tray surface, one canvas', () => {
  it('rounds one pane and paints the margin around it', () => {
    const style = paneTraySurfaceLayers({
      width: 1000,
      height: 600,
      holes: [{ left: 6, top: 6, width: 988, height: 588 }],
      radius: 12,
    });
    const positions = layers(style.backgroundPosition);
    const sizes = layers(style.backgroundSize);
    expect(positions).toHaveLength(8);
    expect(positions.slice(4)).toEqual(['0 0', '0 594px', '0px 0', '994px 0']);
    expect(sizes.slice(4)).toEqual([
      '100% 6px',
      '100% 6px',
      '6px 100%',
      '6px 100%',
    ]);
  });
});

it('paints the gutter between stacked panes across their column only', () => {
  const style = paneTraySurfaceLayers({
    ...GEOMETRY,
    holes: [
      GEOMETRY.holes[0]!,
      { left: 612, top: 370, width: 400, height: 324 },
      { left: 612, top: 6, width: 400, height: 324 },
    ],
  });
  const positions = layers(style.backgroundPosition);
  const sizes = layers(style.backgroundSize);
  const gutter = positions.indexOf('612px 330px');
  expect(gutter).toBeGreaterThanOrEqual(0);
  expect(sizes[gutter]).toBe('400px 40px');
  expect(layers(style.backgroundImage)[gutter]).toBe(
    `linear-gradient(${PANE_TRAY_FILL}, ${PANE_TRAY_FILL})`,
  );
});
